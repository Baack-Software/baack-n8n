import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class BaackApi implements ICredentialType {
	name = 'baackApi';

	displayName = 'Baack API';

	icon: Icon = { light: 'file:../icons/baack.svg', dark: 'file:../icons/baack.dark.svg' };

	documentationUrl = 'https://www.baack.co/docs/guides/getting-started';

	properties: INodeProperties[] = [
		{
			displayName: 'API Client Bearer Token',
			name: 'token',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description:
				'The bearer token of a Baack API client, from Developers > API clients in Baack. It can do whatever its client is permitted to: give the client only the permissions the workflows need.',
		},
		{
			displayName: 'API URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://api.baack.co',
			description: 'The Baack API to connect to. Change it only for a local or staging server.',
		},
		{
			displayName: 'Webhook Subscription Secret',
			name: 'webhookSecret',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			description:
				'Only for the Baack Trigger\'s "Use an Existing Subscription" mode: the secret the subscription was made with. Every delivery\'s signature is checked against it.',
		},
		{
			displayName: 'Webhook Bearer Token',
			name: 'webhookBearerToken',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			description:
				"Only for a subscription with Bearer authentication: the webhook API client's bearer token, required in each delivery's Authorization header. Leave empty for HMAC-SHA256 (signature only).",
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.token}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl.replace(/\\/+$/, "")}}',
			url: '/n/v1/clientcontext',
			method: 'GET',
		},
		rules: [
			{
				type: 'responseSuccessBody',
				properties: {
					key: 'hasBearer',
					value: false,
					message: "Baack didn't accept the bearer token",
				},
			},
		],
	};
}
