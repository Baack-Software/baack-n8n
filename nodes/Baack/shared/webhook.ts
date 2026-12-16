import type { WebhookDelivery, WebhookSubject } from '@baack-software/baack-ts-client';
import { createHmac, timingSafeEqual } from 'crypto';
import { jsonParse } from 'n8n-workflow';

import { Endpoint } from './endpoints';

/** What every Baack delivery signs, in order, as its `Signed-Headers` lists them. */
export const WEBHOOK_SIGNED_HEADERS = 'body,last-modified,idempotency-key';

/** Why a delivery failed to verify. */
export type WebhookRejection = 'signed-headers' | 'signature' | 'authorization' | 'body';

/** A delivery checked: its parsed body, or why it was refused. */
export type DeliveryCheck =
	| { ok: true; delivery: WebhookDelivery }
	| { ok: false; reason: WebhookRejection; message: string };

const refused = (reason: WebhookRejection, message: string): DeliveryCheck => ({
	ok: false,
	reason,
	message,
});

export type HeaderSource = Record<string, string | string[] | undefined>;

export function header(headers: HeaderSource, name: string): string | undefined {
	const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === name);
	const value = key === undefined ? undefined : headers[key];
	return Array.isArray(value) ? value[0] : value;
}

/** The `Signature` a delivery of `body` carries: Base64 HMAC-SHA256 of the body, `Last-Modified` and `Idempotency-Key`. */
export function webhookSignature(
	secret: string,
	body: Buffer | string,
	lastModified: string,
	idempotencyKey: string,
): string {
	return createHmac('sha256', secret)
		.update(typeof body === 'string' ? Buffer.from(body, 'utf8') : body)
		.update(lastModified, 'utf8')
		.update(idempotencyKey, 'utf8')
		.digest('base64');
}

function same(a: string, b: string): boolean {
	const left = Buffer.from(a, 'utf8');
	const right = Buffer.from(b, 'utf8');
	return left.length === right.length && timingSafeEqual(left, right);
}

export interface VerifyOptions {
	/** The body exactly as received, before any parsing. */
	body: Buffer | string;
	headers: HeaderSource;
	/** The subscription's secret. */
	secret: string;
	/** Also require `Authorization: Bearer` with this token. */
	bearer?: string;
}

/**
 * Checks a delivery as `verifyWebhook` in `@baack-software/baack-ts-client` does, and parses its body: refused when the
 * signed headers, the signature or the required bearer token don't match, or the body isn't a delivery.
 */
export function checkDelivery(options: VerifyOptions): DeliveryCheck {
	const { body, headers, secret } = options;
	if (header(headers, 'signed-headers') !== WEBHOOK_SIGNED_HEADERS) {
		return refused('signed-headers', `Signed-Headers isn't "${WEBHOOK_SIGNED_HEADERS}"`);
	}
	const expected = webhookSignature(
		secret,
		body,
		header(headers, 'last-modified') ?? '',
		header(headers, 'idempotency-key') ?? '',
	);
	if (!same(header(headers, 'signature') ?? '', expected)) {
		return refused('signature', "The signature doesn't match the subscription's secret");
	}
	if (options.bearer && !same(header(headers, 'authorization') ?? '', `Bearer ${options.bearer}`)) {
		return refused('authorization', "Authorization isn't the expected bearer token");
	}
	const delivery = parseDelivery(typeof body === 'string' ? body : body.toString('utf8'));
	return delivery
		? { ok: true, delivery }
		: refused('body', 'The body has no trigger with a URN, subject and event');
}

/** A delivery's body, when it has the parts the trigger relies on. Unchecked: verify it before trusting it. */
export function parseDelivery(text: string): WebhookDelivery | undefined {
	// jsonParse ignores an undefined fallback, so null stands for "not JSON".
	const delivery = jsonParse<WebhookDelivery | null>(text, { fallbackValue: null });
	return delivery?.trigger?.urn && delivery.trigger.subject && delivery.trigger.event
		? delivery
		: undefined;
}

/**
 * The kinds of record a webhook can watch. Baack's webhook reference lists the CRM ones added here, but the client's
 * types don't yet.
 */
export type Subject =
	| WebhookSubject
	| 'DEAL'
	| 'LEAD'
	| 'PAYMENT_INVOICE'
	| 'PAYMENT_INVOICE_LINE'
	| 'PAYMENT_INVOICE_REMITTANCE';

/**
 * Where each kind of record a trigger can be about is read, by its subject. Bearer and OAuth tokens are left out on
 * purpose: a workflow has no business reading credentials.
 */
export const SUBJECT_ENDPOINTS: Partial<Record<Subject, string>> = {
	ADDRESS: Endpoint.ADDRESS,
	API_CLIENT: Endpoint.API_CLIENT,
	BOOLEAN_ITEM: Endpoint.BOOLEAN,
	CLIENT_IDENTIFIER: Endpoint.CLIENT_IDENTIFIER,
	COMPANY: Endpoint.COMPANY,
	DATETIME_ITEM: Endpoint.DATE_TIME,
	DEAL: Endpoint.DEAL,
	DOUBLE_ITEM: Endpoint.DOUBLE,
	EMAIL: Endpoint.EMAIL,
	ENTITY: Endpoint.ENTITY,
	ENTITY_LIST: Endpoint.ENTITY_LIST,
	GROUP: Endpoint.GROUP,
	GROUP_MEMBERSHIP: Endpoint.GROUP_MEMBERSHIP,
	IDENTITY: Endpoint.IDENTITY,
	IMAGE_ITEM: Endpoint.IMAGE,
	JSON_ITEM: Endpoint.JSON,
	LATLONG_ITEM: Endpoint.LAT_LONG,
	LEAD: Endpoint.LEAD,
	LINK_ITEM: Endpoint.LINK,
	LONG_ITEM: Endpoint.LONG,
	MARKDOWN_ITEM: Endpoint.MARKDOWN,
	MESSAGE_THREAD: Endpoint.MESSAGE_THREAD,
	MESSAGE_THREAD_NOTIFICATION: Endpoint.MESSAGE_THREAD_NOTIFICATION,
	MONEY_ITEM: Endpoint.MONEY,
	PAYMENT_INVOICE: Endpoint.PAYMENT_INVOICE,
	PAYMENT_INVOICE_LINE: Endpoint.INVOICE_LINE,
	PAYMENT_INVOICE_REMITTANCE: Endpoint.INVOICE_REMITTANCE,
	PERMISSION: Endpoint.PERMISSION,
	PERSON: Endpoint.PERSON,
	PERSON_NAME: Endpoint.PERSON_NAME,
	PROJECT: Endpoint.PROJECT,
	REFERENCE_ITEM: Endpoint.REFERENCE,
	ROLE: Endpoint.ROLE,
	TASK: Endpoint.TASK,
	TELEPHONE: Endpoint.TELEPHONE,
	TEMPLATE_ITEM: Endpoint.TEMPLATE,
	TEXT_ITEM: Endpoint.TEXT,
	THREAD_POST: Endpoint.THREAD_POST,
	WEBHOOK_SUBSCRIPTION: Endpoint.WEBHOOK_SUBSCRIPTION,
	WORKFLOW: Endpoint.WORKFLOW,
};

/** Every subject a subscription can watch, with a label, in the order the trigger lists them. */
export const WEBHOOK_SUBJECTS: { name: string; value: Subject; description?: string }[] = [
	{ name: 'Address', value: 'ADDRESS' },
	{ name: 'API Client', value: 'API_CLIENT' },
	{ name: 'Bearer Token', value: 'BEARER_TOKEN' },
	{ name: 'Boolean Item', value: 'BOOLEAN_ITEM' },
	{ name: 'Client Identifier', value: 'CLIENT_IDENTIFIER' },
	{ name: 'Company', value: 'COMPANY' },
	{ name: 'Date Time Item', value: 'DATETIME_ITEM' },
	{ name: 'Deal', value: 'DEAL' },
	{ name: 'Double Item', value: 'DOUBLE_ITEM' },
	{ name: 'Email', value: 'EMAIL' },
	{
		name: 'Entity',
		value: 'ENTITY',
		description: 'A content entity, such as a page, including publishes',
	},
	{ name: 'Entity List', value: 'ENTITY_LIST' },
	{ name: 'Group', value: 'GROUP' },
	{ name: 'Group Membership', value: 'GROUP_MEMBERSHIP' },
	{ name: 'Identity', value: 'IDENTITY', description: 'A person or contact' },
	{ name: 'Image Item', value: 'IMAGE_ITEM' },
	{ name: 'Invoice', value: 'PAYMENT_INVOICE' },
	{ name: 'Invoice Line', value: 'PAYMENT_INVOICE_LINE' },
	{
		name: 'Invoice Payment',
		value: 'PAYMENT_INVOICE_REMITTANCE',
		description: 'A payment recorded against an invoice',
	},
	{ name: 'JSON Item', value: 'JSON_ITEM' },
	{ name: 'Lat Long Item', value: 'LATLONG_ITEM' },
	{ name: 'Lead', value: 'LEAD' },
	{ name: 'Link Item', value: 'LINK_ITEM' },
	{ name: 'Long Item', value: 'LONG_ITEM' },
	{ name: 'Markdown Item', value: 'MARKDOWN_ITEM' },
	{ name: 'Message Thread', value: 'MESSAGE_THREAD' },
	{ name: 'Message Thread Notification', value: 'MESSAGE_THREAD_NOTIFICATION' },
	{ name: 'Money Item', value: 'MONEY_ITEM' },
	{ name: 'OAuth Token', value: 'OAUTH_TOKEN' },
	{ name: 'Permission', value: 'PERMISSION' },
	{ name: 'Person', value: 'PERSON' },
	{ name: 'Person Name', value: 'PERSON_NAME' },
	{ name: 'Project', value: 'PROJECT' },
	{ name: 'Reference Item', value: 'REFERENCE_ITEM' },
	{ name: 'Role', value: 'ROLE' },
	{ name: 'Task', value: 'TASK' },
	{ name: 'Telephone', value: 'TELEPHONE' },
	{ name: 'Template Item', value: 'TEMPLATE_ITEM' },
	{ name: 'Text Item', value: 'TEXT_ITEM' },
	{ name: 'Thread Post', value: 'THREAD_POST' },
	{
		name: 'Webhook Subscription',
		value: 'WEBHOOK_SUBSCRIPTION',
		description: 'Learn when a subscription is cancelled or expires',
	},
	{ name: 'Workflow', value: 'WORKFLOW' },
];
