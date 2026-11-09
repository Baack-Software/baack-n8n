import type { Icon, ICredentialType, INodeProperties } from 'n8n-workflow';

/**
 * The secret of a webhook subscription made by hand in Baack, for the Baack Trigger's "Use an existing subscription"
 * mode. Deliveries are checked against it; nothing is sent to Baack with it, so it's tested by the trigger node.
 */
export class BaackWebhookApi implements ICredentialType {
	name = 'baackWebhookApi';

	displayName = 'Baack Webhook Subscription API';

	icon: Icon = { light: 'file:../icons/baack.svg', dark: 'file:../icons/baack.dark.svg' };

	documentationUrl = 'https://www.baack.co/docs/guides/webhooks-getting-started';

	properties: INodeProperties[] = [
		{
			displayName: 'Subscription Secret',
			name: 'secret',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description:
				"The secret the subscription was made with. Every delivery's signature is checked against it.",
		},
		{
			displayName: 'Bearer Token',
			name: 'bearerToken',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			description:
				"For a subscription with Bearer authentication: the webhook API client's bearer token, required in each delivery's Authorization header. Leave empty for HMAC-SHA256 (signature only).",
		},
	];
}
