import type {
	WebhookEvent,
	WebhookSubject,
	WebhookSubscription,
} from '@baack-software/baack-ts-client';
import { randomBytes } from 'crypto';
import type {
	ICredentialsDecrypted,
	ICredentialTestFunctions,
	IDataObject,
	IHookFunctions,
	INodeCredentialTestResult,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import type { BaackApi } from '../Baack/shared/api';
import { baackApi, nodeError } from '../Baack/shared/context';
import { Endpoint } from '../Baack/shared/endpoints';
import { parseTimestamp, ref, timestampInDays } from '../Baack/shared/values';
import {
	checkDelivery,
	header,
	parseDelivery,
	SUBJECT_ENDPOINTS,
	WEBHOOK_SUBJECTS,
	type DeliveryCheck,
	type HeaderSource,
} from '../Baack/shared/webhook';

/** A subscription lasts at most 90 days; ask for a little less so the API never refuses the date. */
export const SUBSCRIPTION_DAYS = 89;
/** Renew a subscription once it has fewer days than this left. */
export const RENEW_WITHIN_DAYS = 30;

const EVENTS = ['CREATE', 'UPDATE', 'DELETE'] as const;
type Change = (typeof EVENTS)[number];

/** A subscription this node made, kept in the workflow's static data by URN. */
export interface StoredSubscription {
	secret: string;
	destinationUrl: string;
	subject: WebhookSubject;
	event: WebhookEvent;
	/** When it expires, as the API takes it (UTC, no zone). */
	expires: string;
}

interface StaticData {
	subscriptions?: Record<string, StoredSubscription>;
}

/** The subscription event that covers the chosen changes: one of them, or ALL, filtered on receipt. */
export function subscriptionEvent(events: readonly string[]): WebhookEvent {
	const chosen = EVENTS.filter((event) => events.includes(event));
	return chosen.length === 1 ? chosen[0]! : 'ALL';
}

/** Whether a stored subscription expires within `days` of `now`, or can't tell. */
export function expiresWithin(expires: string, days: number, now = new Date()): boolean {
	const at = parseTimestamp(expires);
	return !at || at.getTime() - now.getTime() < days * 86_400_000;
}

function stored(context: IHookFunctions | IWebhookFunctions): Record<string, StoredSubscription> {
	const data = context.getWorkflowStaticData('node') as StaticData;
	data.subscriptions ??= {};
	return data.subscriptions;
}

/** The subscriptions this node made for `url`, by URN. */
function mine(context: IHookFunctions, url: string): [string, StoredSubscription][] {
	return Object.entries(stored(context)).filter(
		([, subscription]) => subscription.destinationUrl === url,
	);
}

/** Extends a subscription by another SUBSCRIPTION_DAYS. The update sends it whole, with the secret it was made with. */
async function renew(api: BaackApi, urn: string, subscription: StoredSubscription): Promise<void> {
	const current = await api.read<IDataObject>(Endpoint.WEBHOOK_SUBSCRIPTION, urn);
	const expires = timestampInDays(SUBSCRIPTION_DAYS);
	await api.update(Endpoint.WEBHOOK_SUBSCRIPTION, urn, {
		...current,
		urn,
		secret: subscription.secret,
		expirationTimestamp: expires,
	});
	subscription.expires = expires;
}

/** Deletes a subscription; one that's already gone counts as deleted. */
const unsubscribe = (api: BaackApi, urn: string) =>
	api.deleteIfExists(Endpoint.WEBHOOK_SUBSCRIPTION, urn);

function chosenSubjects(context: IHookFunctions | IWebhookFunctions): WebhookSubject[] {
	return [...new Set(context.getNodeParameter('subjects', []) as WebhookSubject[])];
}

export class BaackTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Baack Trigger',
		name: 'baackTrigger',
		icon: { light: 'file:../../icons/baack.svg', dark: 'file:../../icons/baack.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["subjects"].join(", ")}}',
		description: 'Starts the workflow when Baack records are created, updated or deleted',
		defaults: { name: 'Baack Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{ name: 'baackApi', required: true },
			{
				name: 'baackWebhookApi',
				required: true,
				testedBy: 'baackWebhookSecretTest',
				displayOptions: { show: { subscription: ['existing'] } },
			},
		],
		webhooks: [
			{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' },
		],
		properties: [
			{
				displayName: 'Subscription',
				name: 'subscription',
				type: 'options',
				options: [
					{
						name: 'Create It Automatically',
						value: 'automatic',
						description:
							'Subscribe through the API when the workflow is activated, and unsubscribe when it is deactivated',
					},
					{
						name: 'Use an Existing Subscription',
						value: 'existing',
						description:
							"Point a subscription made in Baack at this node's production URL, and give its secret in the credential",
					},
				],
				default: 'automatic',
			},
			{
				displayName: 'Watch',
				name: 'subjects',
				type: 'multiOptions',
				options: WEBHOOK_SUBJECTS,
				required: true,
				default: ['TASK'],
				description:
					'The kinds of record whose changes start the workflow: one subscription is made for each',
				displayOptions: { show: { subscription: ['automatic'] } },
			},
			{
				displayName: 'Only For',
				name: 'subjects',
				type: 'multiOptions',
				options: WEBHOOK_SUBJECTS,
				default: [],
				description:
					'Start only for changes to these kinds of record. Empty: any the subscription sends.',
				displayOptions: { show: { subscription: ['existing'] } },
			},
			{
				displayName: 'Changes',
				name: 'events',
				type: 'multiOptions',
				options: [
					{ name: 'Created', value: 'CREATE' },
					{ name: 'Deleted', value: 'DELETE' },
					{ name: 'Updated', value: 'UPDATE' },
				],
				required: true,
				default: ['CREATE', 'UPDATE', 'DELETE'],
			},
			{
				displayName: 'Read Changed Record',
				name: 'fetchRecord',
				type: 'boolean',
				default: true,
				description:
					'Whether to read the record that changed and output it as `record`. Deliveries carry only its URN. Not for deletes.',
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: { show: { subscription: ['automatic'] } },
				options: [
					{
						displayName: 'Max Deliveries per Minute',
						name: 'eventsPerMinute',
						type: 'number',
						typeOptions: { minValue: 1 },
						default: 600,
						description: 'Baack holds back deliveries beyond this rate, and sends them later',
					},
					{
						displayName: 'Webhook API Client URN',
						name: 'apiClient',
						type: 'string',
						default: '',
						description:
							"The API client deliveries are made as, scoped to webhook.baack.co. Default: the credential's own API client.",
					},
				],
			},
		],
	};

	methods = {
		credentialTest: {
			async baackWebhookSecretTest(
				this: ICredentialTestFunctions,
				credential: ICredentialsDecrypted,
			): Promise<INodeCredentialTestResult> {
				const secret = credential.data?.secret;
				return typeof secret === 'string' && secret.trim()
					? { status: 'OK', message: 'Deliveries will be checked against this secret' }
					: { status: 'Error', message: "Enter the subscription's secret" };
			},
		},
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				if (this.getNodeParameter('subscription') === 'existing') return true;
				const url = this.getNodeWebhookUrl('default');
				if (!url) return false;
				const made = mine(this, url);
				if (made.length === 0) return false;
				const api = await baackApi.call(this);
				const subscriptions = stored(this);

				const subjects = chosenSubjects(this);
				const event = subscriptionEvent(this.getNodeParameter('events', []) as string[]);
				const sameChoice =
					made.length === subjects.length &&
					made.every(
						([, subscription]) =>
							subjects.includes(subscription.subject) && subscription.event === event,
					);
				let usable = sameChoice;
				if (usable) {
					for (const [urn, subscription] of made) {
						const current = await api.readIfExists<WebhookSubscription>(
							Endpoint.WEBHOOK_SUBSCRIPTION,
							urn,
						);
						// Baack expires a subscription when a delivery fails for good, or when it is disabled.
						const expires = current?.expirationTimestamp ?? subscription.expires;
						if (!current || expiresWithin(expires, 0)) {
							usable = false;
							break;
						}
						subscription.expires = expires;
						if (expiresWithin(expires, RENEW_WITHIN_DAYS)) await renew(api, urn, subscription);
					}
				}
				if (usable) return true;

				// Different choices, or one has gone: remove them all, and let create make them again.
				for (const [urn] of made) {
					await unsubscribe(api, urn);
					delete subscriptions[urn];
				}
				return false;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				if (this.getNodeParameter('subscription') === 'existing') return true;
				const url = this.getNodeWebhookUrl('default');
				if (!url)
					throw new NodeOperationError(this.getNode(), 'n8n gave this trigger no webhook URL');
				const subjects = chosenSubjects(this);
				if (subjects.length === 0)
					throw new NodeOperationError(
						this.getNode(),
						'Choose at least one kind of record to watch',
					);
				const options = this.getNodeParameter('options', {}) as IDataObject;
				const event = subscriptionEvent(this.getNodeParameter('events', []) as string[]);
				const api = await baackApi.call(this);
				const subscriptions = stored(this);

				let apiClient = typeof options.apiClient === 'string' ? options.apiClient.trim() : '';
				apiClient ||= (await api.clientContext()).client?.urn ?? '';
				if (!apiClient) {
					throw new NodeOperationError(
						this.getNode(),
						'No API client for the deliveries: set Options > Webhook API Client URN',
					);
				}

				const made: string[] = [];
				try {
					for (const subject of subjects) {
						const secret = randomBytes(32).toString('base64url');
						const expires = timestampInDays(SUBSCRIPTION_DAYS);
						const created = await api.create<WebhookSubscription>(Endpoint.WEBHOOK_SUBSCRIPTION, {
							apiClient: ref(apiClient),
							auth: 'HMAC_SHA256',
							subject,
							event,
							eventsPerMinute: (options.eventsPerMinute as number | undefined) ?? 600,
							expirationTimestamp: expires,
							destinationUrl: url,
							secret,
						});
						if (!created?.urn)
							throw new NodeOperationError(
								this.getNode(),
								'Baack made a subscription without a URN',
							);
						made.push(created.urn);
						subscriptions[created.urn] = { secret, destinationUrl: url, subject, event, expires };
					}
				} catch (error) {
					// Don't leave some subjects subscribed when another failed.
					for (const urn of made) {
						await unsubscribe(api, urn).catch(() => undefined);
						delete subscriptions[urn];
					}
					throw nodeError(this, error);
				}
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				if (this.getNodeParameter('subscription') === 'existing') return true;
				const url = this.getNodeWebhookUrl('default');
				if (!url) return true;
				const api = await baackApi.call(this);
				const subscriptions = stored(this);
				for (const [urn] of mine(this, url)) {
					await unsubscribe(api, urn);
					delete subscriptions[urn];
				}
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const request = this.getRequestObject();
		if (!request.rawBody && typeof request.readRawBody === 'function') await request.readRawBody();
		const body = request.rawBody ?? Buffer.from('');
		const headers = this.getHeaderData() as HeaderSource;
		const existing = this.getNodeParameter('subscription') === 'existing';

		let subscription: StoredSubscription | undefined;
		let check: DeliveryCheck;
		if (existing) {
			const credential = await this.getCredentials<{ secret: string; bearerToken?: string }>(
				'baackWebhookApi',
			);
			const bearer = credential.bearerToken?.trim();
			check = checkDelivery({
				body,
				headers,
				secret: credential.secret,
				...(bearer ? { bearer } : {}),
			});
		} else {
			// Which subscription it claims to be for picks the secret; the signature then proves the claim.
			const claimed = parseDelivery(body.toString('utf8'))?.subscription?.urn ?? '';
			subscription = stored(this)[claimed];
			check = subscription
				? checkDelivery({ body, headers, secret: subscription.secret })
				: {
						ok: false,
						reason: 'signature',
						message: 'The delivery is for a subscription this node did not make',
					};
		}
		if (!check.ok) {
			// Baack ends a subscription whose delivery fails for good: only a delivery that isn't Baack's is refused.
			this.getResponseObject().status(401).send(check.message).end();
			return { noWebhookResponse: true };
		}
		const { delivery } = check;

		const { trigger } = delivery;
		const events = this.getNodeParameter('events', []) as string[];
		const subjects = chosenSubjects(this);
		if (
			(events.length > 0 && !events.includes(trigger.event as Change)) ||
			(subjects.length > 0 && !subjects.includes(trigger.subject))
		) {
			return { webhookResponse: 'Received; not a change this workflow starts for' };
		}

		// Baack waits for the answer, so a failing read is tried only once more.
		const api =
			this.getNodeParameter('fetchRecord', true) || subscription
				? await baackApi.call(this, { attempts: 2 })
				: undefined;
		if (api && subscription && expiresWithin(subscription.expires, RENEW_WITHIN_DAYS)) {
			try {
				await renew(api, delivery.subscription.urn, subscription);
			} catch (error) {
				// The delivery is still answered and run; the next delivery or activation tries again.
				this.logger.warn(
					`Couldn't renew Baack subscription ${delivery.subscription.urn}: ${(error as Error).message}`,
				);
			}
		}

		const urn = delivery.v1?.urn || trigger.targetUrn;
		const output: IDataObject = {
			event: trigger.event,
			subject: trigger.subject,
			urn,
			url: delivery.v1?.url ?? null,
			owner: trigger.owner?.urn ?? null,
			timestamp: trigger.timestamp,
			triggerUrn: trigger.urn,
			subscriptionUrn: delivery.subscription.urn,
			idempotencyKey: header(headers, 'idempotency-key') ?? trigger.urn,
			attempt: Number(header(headers, 'x-attempt-number') ?? 0),
		};

		const endpoint = SUBJECT_ENDPOINTS[trigger.subject];
		if (
			api &&
			this.getNodeParameter('fetchRecord', true) &&
			trigger.event !== 'DELETE' &&
			endpoint &&
			urn
		) {
			try {
				output.record = await api.read<IDataObject>(endpoint, urn);
			} catch (error) {
				// Answering an error would make Baack end the subscription, so the workflow gets the failure instead.
				output.record = null;
				output.recordError = nodeError(this, error).message;
			}
		}

		return { workflowData: [this.helpers.returnJsonArray([output])] };
	}
}
