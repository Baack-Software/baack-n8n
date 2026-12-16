'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { NodeApiError } = require('n8n-workflow');

const {
	BaackTrigger,
	subscriptionEvent,
	expiresWithin,
} = require('../dist/nodes/BaackTrigger/BaackTrigger.node');
const { webhookSignature, WEBHOOK_SIGNED_HEADERS } = require('../dist/nodes/Baack/shared/webhook');
const { timestampInDays } = require('../dist/nodes/Baack/shared/values');
const { NODE, fakeApi } = require('./helpers');

const URL_PROD = 'https://n8n.example.test/webhook/abc/webhook';

function context({
	params = {},
	routes = {},
	staticData = {},
	body,
	headers = {},
	credentials = {},
} = {}) {
	const fake = fakeApi(routes);
	const response = {
		statusCode: 200,
		body: undefined,
		status(code) {
			this.statusCode = code;
			return this;
		},
		send(text) {
			this.body = text;
			return this;
		},
		end() {
			return this;
		},
	};
	const all = {
		subscription: 'automatic',
		subjects: ['TASK'],
		events: ['CREATE', 'UPDATE', 'DELETE'],
		fetchRecord: true,
		options: {},
		...params,
	};
	const ctx = {
		getNode: () => NODE,
		getNodeParameter: (name, fallback) => (name in all ? all[name] : fallback),
		getNodeWebhookUrl: () => URL_PROD,
		getWorkflowStaticData: () => staticData,
		getCredentials: async (type) =>
			({ baackApi: { token: 't', baseUrl: 'https://api.example.test' }, ...credentials })[type],
		helpers: {
			httpRequestWithAuthentication: async (_type, options) => fake.send(options),
			returnJsonArray: (items) => items.map((json) => ({ json })),
		},
		getRequestObject: () => ({ rawBody: Buffer.from(body ?? '') }),
		getHeaderData: () => headers,
		getResponseObject: () => response,
		logger: { warn() {} },
	};
	return { ctx, calls: fake.calls, response, staticData };
}

const hooks = new BaackTrigger().webhookMethods.default;
const trigger = new BaackTrigger();

test('the subscription event covers the chosen changes', () => {
	assert.equal(subscriptionEvent(['CREATE']), 'CREATE');
	assert.equal(subscriptionEvent(['CREATE', 'UPDATE']), 'ALL');
	assert.equal(subscriptionEvent(['CREATE', 'UPDATE', 'DELETE']), 'ALL');
	assert.equal(expiresWithin(timestampInDays(10), 30), true);
	assert.equal(expiresWithin(timestampInDays(60), 30), false);
	assert.equal(expiresWithin('', 30), true);
});

test('activating subscribes once per subject, signed with a fresh secret, for under 90 days', async () => {
	let next = 0;
	const { ctx, calls, staticData } = context({
		params: { subjects: ['TASK', 'ENTITY'], events: ['UPDATE'] },
		routes: {
			'GET /n/v1/clientcontext': {
				body: { client: { urn: 'webhook-client' }, company: { urn: 'co' } },
			},
			'POST /n/v1/webhooksubscription/': () => ({ status: 201, body: { urn: `sub-${++next}` } }),
		},
	});
	assert.equal(await hooks.create.call(ctx), true);
	const posts = calls.filter((call) => call.method === 'POST');
	assert.equal(posts.length, 2);
	assert.deepEqual(
		posts.map((post) => post.body.subject),
		['TASK', 'ENTITY'],
	);
	for (const { body } of posts) {
		assert.deepEqual(body.apiClient, { urn: 'webhook-client' });
		assert.equal(body.auth, 'HMAC_SHA256');
		assert.equal(body.event, 'UPDATE');
		assert.equal(body.eventsPerMinute, 600);
		assert.equal(body.destinationUrl, URL_PROD);
		assert.ok(body.secret.length >= 40);
		const days = (Date.parse(`${body.expirationTimestamp}Z`) - Date.now()) / 86_400_000;
		assert.ok(days > 88 && days < 90, `expires in ${days} days`);
	}
	assert.notEqual(posts[0].body.secret, posts[1].body.secret);
	assert.deepEqual(Object.keys(staticData.subscriptions), ['sub-1', 'sub-2']);
	assert.equal(staticData.subscriptions['sub-1'].secret, posts[0].body.secret);
});

test('a refused subscription unsubscribes the ones already made', async () => {
	const { ctx, calls, staticData } = context({
		params: { subjects: ['TASK', 'ENTITY'], options: { apiClient: 'given-client' } },
		routes: {
			'POST /n/v1/webhooksubscription/': [
				{ status: 201, body: { urn: 'sub-1' } },
				{ status: 400, body: { apiCode: 'INVALID_REPRESENTATION', detail: 'subject' } },
			],
			'DELETE /n/v1/webhooksubscription/sub-1': { status: 202, body: '' },
		},
	});
	await assert.rejects(
		hooks.create.call(ctx),
		(error) => error instanceof NodeApiError && error.httpCode === '400',
	);
	assert.ok(calls.some((call) => call.key === 'DELETE /n/v1/webhooksubscription/sub-1'));
	assert.equal(
		calls.some((call) => call.path === '/n/v1/clientcontext'),
		false,
	);
	assert.deepEqual(staticData.subscriptions, {});
});

const storedSub = (overrides = {}) => ({
	secret: 'stored-secret',
	destinationUrl: URL_PROD,
	subject: 'TASK',
	event: 'ALL',
	expires: timestampInDays(80),
	...overrides,
});

test('an active subscription is kept, and renewed with its own secret when it is close to expiring', async () => {
	const { ctx, calls, staticData } = context({
		staticData: { subscriptions: { 'sub-1': storedSub({ expires: timestampInDays(10) }) } },
		routes: {
			'GET /n/v1/webhooksubscription/sub-1': {
				body: {
					urn: 'sub-1',
					subject: 'TASK',
					event: 'ALL',
					secret: '********',
					expirationTimestamp: timestampInDays(10),
				},
			},
			'PUT /n/v1/webhooksubscription/sub-1': { status: 202, body: {} },
		},
	});
	assert.equal(await hooks.checkExists.call(ctx), true);
	const put = calls.find((call) => call.method === 'PUT');
	assert.equal(put.body.secret, 'stored-secret');
	assert.ok(expiresWithin(put.body.expirationTimestamp, 88) === false);
	assert.equal(staticData.subscriptions['sub-1'].expires, put.body.expirationTimestamp);
});

test('a subscription that has gone, or no longer matches the choices, is made again', async () => {
	const gone = context({
		staticData: {
			subscriptions: { 'sub-1': storedSub(), 'sub-2': storedSub({ subject: 'ENTITY' }) },
		},
		params: { subjects: ['TASK', 'ENTITY'] },
		routes: {
			'GET /n/v1/webhooksubscription/sub-1': {
				body: { urn: 'sub-1', expirationTimestamp: timestampInDays(80) },
			},
			'DELETE /n/v1/webhooksubscription/sub-1': { status: 202, body: '' },
		},
	});
	assert.equal(await hooks.checkExists.call(gone.ctx), false);
	assert.deepEqual(gone.staticData.subscriptions, {});

	const changed = context({
		staticData: { subscriptions: { 'sub-1': storedSub() } },
		params: { subjects: ['PROJECT'] },
		routes: { 'DELETE /n/v1/webhooksubscription/sub-1': { status: 202, body: '' } },
	});
	assert.equal(await hooks.checkExists.call(changed.ctx), false);
	assert.ok(changed.calls.some((call) => call.method === 'DELETE'));
});

test('deactivating unsubscribes only this URL’s subscriptions', async () => {
	const { ctx, calls, staticData } = context({
		staticData: {
			subscriptions: {
				'sub-1': storedSub(),
				'sub-test': storedSub({
					destinationUrl: 'https://n8n.example.test/webhook-test/abc/webhook',
				}),
			},
		},
		routes: { 'DELETE /n/v1/webhooksubscription/sub-1': { status: 202, body: '' } },
	});
	assert.equal(await hooks.delete.call(ctx), true);
	assert.deepEqual(
		calls.map((call) => call.key),
		['DELETE /n/v1/webhooksubscription/sub-1'],
	);
	assert.deepEqual(Object.keys(staticData.subscriptions), ['sub-test']);
});

function delivery(
	event = 'UPDATE',
	subscription = 'sub-1',
	secret = 'stored-secret',
	subject = 'TASK',
) {
	const body = JSON.stringify({
		trigger: {
			urn: 'trig-1',
			owner: { urn: 'co', url: '' },
			timestamp: '2026-11-09T14:02:00',
			event,
			subject,
			targetUrn: 't1',
		},
		subscription: { urn: subscription, url: '' },
		v1: { urn: 't1', url: '' },
	});
	const headers = {
		'signed-headers': WEBHOOK_SIGNED_HEADERS,
		'last-modified': '2026-11-09T14:02:00.000',
		'idempotency-key': 'trig-1',
		'x-attempt-number': '0',
		signature: webhookSignature(secret, body, '2026-11-09T14:02:00.000', 'trig-1'),
	};
	return { body, headers };
}

test('a verified delivery starts the workflow with the changed record', async () => {
	const { ctx } = context({
		staticData: { subscriptions: { 'sub-1': storedSub() } },
		...delivery(),
		routes: {
			'GET /n/v1/task/t1': { body: { urn: 't1', title: 'Call back', status: 'IN_PROGRESS' } },
		},
	});
	const result = await trigger.webhook.call(ctx);
	const [[{ json }]] = result.workflowData;
	assert.equal(json.event, 'UPDATE');
	assert.equal(json.subject, 'TASK');
	assert.equal(json.urn, 't1');
	assert.equal(json.idempotencyKey, 'trig-1');
	assert.equal(json.record.title, 'Call back');
});

for (const [subject, path] of [
	['LEAD', 'lead'],
	['DEAL', 'deal'],
	['PAYMENT_INVOICE', 'paymentinvoice'],
	['PAYMENT_INVOICE_LINE', 'invoiceline'],
	['PAYMENT_INVOICE_REMITTANCE', 'invoiceremittance'],
]) {
	test(`${subject} can be chosen, is subscribed to, and its changed record is read`, async () => {
		for (const property of trigger.description.properties.filter((p) => p.name === 'subjects')) {
			assert.ok(property.options.some((option) => option.value === subject));
		}

		const activation = context({
			params: { subjects: [subject], options: { apiClient: 'given-client' } },
			routes: {
				'POST /n/v1/webhooksubscription/': { status: 201, body: { urn: 'sub-1' } },
			},
		});
		assert.equal(await hooks.create.call(activation.ctx), true);
		assert.equal(activation.calls[0].body.subject, subject);

		const { ctx } = context({
			params: { subjects: [subject] },
			staticData: { subscriptions: { 'sub-1': storedSub({ subject }) } },
			...delivery('UPDATE', 'sub-1', 'stored-secret', subject),
			routes: { [`GET /n/v1/${path}/t1`]: { body: { urn: 't1', label: 'changed' } } },
		});
		const [[{ json }]] = (await trigger.webhook.call(ctx)).workflowData;
		assert.equal(json.subject, subject);
		assert.equal(json.record.label, 'changed');
	});
}

test('a delivery that is not Baack’s is refused with 401 and starts nothing', async () => {
	const { ctx, response } = context({
		staticData: { subscriptions: { 'sub-1': storedSub() } },
		...delivery('UPDATE', 'sub-1', 'wrong-secret'),
	});
	assert.deepEqual(await trigger.webhook.call(ctx), { noWebhookResponse: true });
	assert.equal(response.statusCode, 401);

	const unknown = context({ staticData: { subscriptions: {} }, ...delivery('UPDATE', 'sub-9') });
	assert.deepEqual(await trigger.webhook.call(unknown.ctx), { noWebhookResponse: true });
	assert.equal(unknown.response.statusCode, 401);
});

test('a change the workflow does not start for is answered without running it', async () => {
	const { ctx, calls } = context({
		staticData: { subscriptions: { 'sub-1': storedSub() } },
		params: { events: ['CREATE'] },
		...delivery('UPDATE'),
	});
	const result = await trigger.webhook.call(ctx);
	assert.equal(result.workflowData, undefined);
	assert.match(result.webhookResponse, /not a change/);
	assert.equal(calls.length, 0);
});

test('a record that cannot be read is reported to the workflow, not answered as an error', async () => {
	const { ctx } = context({
		staticData: { subscriptions: { 'sub-1': storedSub() } },
		...delivery(),
		routes: { 'GET /n/v1/task/t1': { status: 500, body: '' } },
	});
	const [[{ json }]] = (await trigger.webhook.call(ctx)).workflowData;
	assert.equal(json.record, null);
	assert.match(json.recordError, /500/);
});

test('an existing subscription is checked against the credential’s secret, and its record not read for a delete', async () => {
	const { ctx, calls } = context({
		params: { subscription: 'existing', subjects: [] },
		credentials: {
			baackApi: { token: 't', baseUrl: 'https://api.example.test', webhookSecret: 'hand-made' },
		},
		...delivery('DELETE', 'any-sub', 'hand-made'),
	});
	const [[{ json }]] = (await trigger.webhook.call(ctx)).workflowData;
	assert.equal(json.event, 'DELETE');
	assert.equal('record' in json, false);
	assert.equal(calls.length, 0);
	assert.equal(await hooks.create.call(ctx), true);
	assert.equal(await hooks.checkExists.call(ctx), true);
});

test('an existing subscription without a secret in the credential is refused with 401', async () => {
	const { ctx, response } = context({
		params: { subscription: 'existing', subjects: [] },
		...delivery('UPDATE', 'any-sub', 'hand-made'),
	});
	assert.deepEqual(await trigger.webhook.call(ctx), { noWebhookResponse: true });
	assert.equal(response.statusCode, 401);
});
