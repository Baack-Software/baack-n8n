'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { NodeApiError } = require('n8n-workflow');

const { BaackApi, httpStatus } = require('../dist/nodes/Baack/shared/api');
const { join } = require('../dist/nodes/Baack/shared/endpoints');
const values = require('../dist/nodes/Baack/shared/values');
const webhook = require('../dist/nodes/Baack/shared/webhook');
const { NODE, fakeApi, noPause } = require('./helpers');

// ==========================================
// VALUES
// ==========================================

test('timestamps are UTC with milliseconds and no zone', () => {
	assert.equal(values.toBaackTimestamp('2026-11-09T14:02:00Z'), '2026-11-09T14:02:00.000');
	assert.equal(values.toBaackTimestamp('2026-11-09T14:02:00.5+01:00'), '2026-11-09T13:02:00.500');
	assert.equal(
		values.toBaackTimestamp(new Date(Date.UTC(2026, 0, 2, 3, 4, 5, 6))),
		'2026-01-02T03:04:05.006',
	);
});

test('a timestamp without a zone is read in the workflow time zone, daylight saving included', () => {
	assert.equal(
		values.toBaackTimestamp('2026-07-01T09:00:00', 'Europe/London'),
		'2026-07-01T08:00:00.000',
	);
	assert.equal(
		values.toBaackTimestamp('2026-12-01T09:00:00', 'Europe/London'),
		'2026-12-01T09:00:00.000',
	);
	assert.equal(
		values.toBaackTimestamp('2026-07-01T09:00:00', 'America/New_York'),
		'2026-07-01T13:00:00.000',
	);
	assert.equal(values.toBaackTimestamp('2026-07-01', 'Asia/Kolkata'), '2026-06-30T18:30:00.000');
	assert.equal(values.toBaackTimestamp('2026-07-01 09:30'), '2026-07-01T09:30:00.000');
});

test('a value that is not a date is refused', () => {
	assert.throws(() => values.toBaackTimestamp('next tuesday'), /isn't a date/);
	assert.throws(() => values.toBaackTimestamp(''), /isn't a date/);
});

test('Baack timestamps parse as UTC', () => {
	assert.equal(
		values.parseTimestamp('2026-11-09T14:02:00.000').toISOString(),
		'2026-11-09T14:02:00.000Z',
	);
	assert.equal(values.parseTimestamp(''), undefined);
	assert.equal(values.parseTimestamp('nonsense'), undefined);
});

test('money is sent in the currency’s minor units', () => {
	assert.deepEqual(values.toMoney(1250.5, 'gbp'), { currencyCode: 'GBP', unitValue: 125050 });
	assert.deepEqual(values.toMoney(1250, 'JPY'), { currencyCode: 'JPY', unitValue: 1250 });
	assert.deepEqual(values.toMoney(0.1 + 0.2, 'EUR'), { currencyCode: 'EUR', unitValue: 30 });
	assert.throws(() => values.toMoney(1, 'pounds'), /ISO 4217/);
});

test('URN lists accept commas, spaces, new lines and arrays, without repeats', () => {
	assert.deepEqual(values.urnList('a, b\nc  a'), ['a', 'b', 'c']);
	assert.deepEqual(values.urnList(['x', ' y ', '']), ['x', 'y']);
	assert.deepEqual(values.urnList(undefined), []);
	assert.equal(values.urnOf({ urn: '' }), undefined);
	assert.equal(values.urnOf({ urn: 'u' }), 'u');
});

test('paths and URNs join endpoints with one slash, encoded once', () => {
	assert.equal(join('/v/v1/entityview/', '/home'), '/v/v1/entityview/home');
	assert.equal(join('/n/v1/task/', 'abc'), '/n/v1/task/abc');
	assert.equal(join('/v/v1/entityview/', '/about us'), '/v/v1/entityview/about%20us');
	assert.equal(join('/v/v1/entityview/', '/about%20us'), '/v/v1/entityview/about%20us');
});

// ==========================================
// WEBHOOK SIGNATURES
// ==========================================

function signed(body, secret, extra = {}) {
	const lastModified = '2026-11-09T14:02:00.000';
	const idempotencyKey = 'trigger-1';
	return {
		'content-type': 'application/json',
		'signed-headers': webhook.WEBHOOK_SIGNED_HEADERS,
		'last-modified': lastModified,
		'idempotency-key': idempotencyKey,
		signature: webhook.webhookSignature(secret, body, lastModified, idempotencyKey),
		...extra,
	};
}

const BODY = JSON.stringify({
	trigger: {
		urn: 'trigger-1',
		owner: { urn: 'co', url: '' },
		timestamp: '2026-11-09T14:02:00',
		event: 'UPDATE',
		subject: 'TASK',
		targetUrn: 't1',
	},
	subscription: { urn: 'sub-1', url: '/n/v1/webhooksubscription/sub-1' },
	v1: { urn: 't1', url: '/n/v1/task/t1' },
});

test('a delivery signed as Baack signs it passes the official client’s verifyWebhook too', async () => {
	const { verifyWebhook } = await import('@baack-software/baack-ts-client');
	const headers = signed(BODY, 's3cret');
	const delivery = await verifyWebhook({ body: BODY, headers, secret: 's3cret' });
	assert.equal(delivery.trigger.event, 'UPDATE');
	const check = webhook.checkDelivery({ body: Buffer.from(BODY), headers, secret: 's3cret' });
	assert.equal(check.ok, true);
	assert.equal(check.delivery.v1.urn, 't1');
});

test('a delivery is refused when anything signed differs', () => {
	const headers = signed(BODY, 's3cret');
	assert.equal(webhook.checkDelivery({ body: BODY, headers, secret: 'other' }).reason, 'signature');
	assert.equal(
		webhook.checkDelivery({ body: BODY.replace('UPDATE', 'DELETE'), headers, secret: 's3cret' })
			.reason,
		'signature',
	);
	assert.equal(
		webhook.checkDelivery({
			body: BODY,
			headers: { ...headers, 'idempotency-key': 'trigger-2' },
			secret: 's3cret',
		}).reason,
		'signature',
	);
	assert.equal(
		webhook.checkDelivery({
			body: BODY,
			headers: { ...headers, 'signed-headers': 'body' },
			secret: 's3cret',
		}).reason,
		'signed-headers',
	);
});

test('a delivery can also be required to carry the bearer token', () => {
	const headers = signed(BODY, 's3cret', { Authorization: 'Bearer tok' });
	assert.equal(
		webhook.checkDelivery({ body: BODY, headers, secret: 's3cret', bearer: 'tok' }).ok,
		true,
	);
	assert.equal(
		webhook.checkDelivery({ body: BODY, headers, secret: 's3cret', bearer: 'nope' }).reason,
		'authorization',
	);
});

test('a signed body that is not a delivery is refused', () => {
	const body = '{"hello":"world"}';
	assert.equal(
		webhook.checkDelivery({ body, headers: signed(body, 's'), secret: 's' }).reason,
		'body',
	);
	assert.equal(webhook.parseDelivery('not json'), undefined);
});

// ==========================================
// THE API
// ==========================================

const api = (routes, options = {}) => {
	const fake = fakeApi(routes);
	return {
		api: new BaackApi(fake.send, 'https://api.example.test/', NODE, { pause: noPause, ...options }),
		calls: fake.calls,
	};
};

test('a search is polled until full, and its pages followed', async () => {
	const { api: client, calls } = api({
		'POST /n/v1/search/': { status: 201, body: { urn: 's1', status: 'PENDING' } },
		'GET /n/v1/search/s1': [
			{ body: { urn: 's1', status: 'RUNNING' } },
			{
				body: {
					urn: 's1',
					status: 'FULL_RESULT',
					items: [{ urn: 'a', type: 'TASK' }],
					pagination: { isMorePages: true, after: 'p2' },
				},
			},
			{
				body: {
					urn: 's1',
					status: 'FULL_RESULT',
					items: [{ urn: 'b', type: 'TASK' }],
					pagination: { isMorePages: false },
				},
			},
		],
	});
	const items = await client.search({
		owner: 'co',
		scopes: ['TASK'],
		context: { entities: [{ urn: 'e' }] },
	});
	assert.deepEqual(
		items.map((item) => item.urn),
		['a', 'b'],
	);
	assert.deepEqual(calls[0].body, {
		owner: { urn: 'co' },
		includeScopes: ['TASK'],
		context: { entities: [{ urn: 'e' }] },
	});
	assert.deepEqual(calls.at(-1).qs, { after: 'p2' });
});

test('a search stops following pages once it has enough', async () => {
	const { api: client, calls } = api({
		'POST /n/v1/search/': {
			body: {
				urn: 's1',
				status: 'FULL_RESULT',
				items: [{ urn: 'a' }, { urn: 'b' }],
				pagination: { isMorePages: true, after: 'p2' },
			},
		},
	});
	assert.deepEqual(
		(await client.search({ owner: 'co', scopes: ['TASK'] }, { max: 1 })).map((i) => i.urn),
		['a'],
	);
	assert.equal(calls.length, 1);
});

test('a search that never completes times out', async () => {
	const { api: client } = api({
		'POST /n/v1/search/': { body: { urn: 's1', status: 'PENDING' } },
		'GET /n/v1/search/s1': { body: { urn: 's1', status: 'RUNNING' } },
	});
	await assert.rejects(
		client.search({ owner: 'co', scopes: ['TASK'] }, { timeoutMs: 1000 }),
		/no full result/,
	);
});

test('reading each record skips the ones deleted since the search', async () => {
	const { api: client } = api({
		'GET /n/v1/task/a': { body: { urn: 'a', status: 'PENDING' } },
		'GET /n/v1/task/c': { body: { urn: 'c', status: 'COMPLETED' } },
	});
	const all = await client.readEach('/n/v1/task/', ['a', 'b', 'c']);
	assert.deepEqual(
		all.map((t) => t.urn),
		['a', 'c'],
	);
	const open = await client.readEach('/n/v1/task/', ['a', 'b', 'c'], {
		keep: (t) => t.status !== 'COMPLETED',
	});
	assert.deepEqual(
		open.map((t) => t.urn),
		['a'],
	);
});

test('a rate-limited write is sent again after Retry-After; other failed writes are not', async () => {
	const waits = [];
	const { api: client, calls } = api(
		{
			'POST /n/v1/task/': [
				{ status: 429, headers: { 'retry-after': '3' }, body: '' },
				{ status: 201, body: { urn: 't' } },
			],
			'POST /n/v1/project/': { status: 503, body: '' },
		},
		{ pause: async (ms) => void waits.push(ms) },
	);
	assert.deepEqual(await client.create('/n/v1/task/', { title: 'x' }), { urn: 't' });
	assert.deepEqual(waits, [3000]);
	await assert.rejects(
		client.create('/n/v1/project/', { name: 'x' }),
		(error) => httpStatus(error) === 503,
	);
	assert.equal(calls.filter((call) => call.path === '/n/v1/project/').length, 1);
});

test('reads are retried after a server error or network failure', async () => {
	const { api: client, calls } = api({
		'GET /n/v1/task/a': [
			new TypeError('socket hang up'),
			{ status: 502, body: '' },
			{ body: { urn: 'a' } },
		],
	});
	assert.deepEqual(await client.read('/n/v1/task/', 'a'), { urn: 'a' });
	assert.equal(calls.length, 3);
});

test("a refusal is a NodeApiError with Baack's code, detail and status", async () => {
	const { api: client } = api({
		'POST /n/v1/task/': {
			status: 400,
			body: { apiCode: 'REPRESENTATION_MISSING_REQUIRED_FIELD', detail: 'owner', httpCode: 400 },
		},
	});
	await assert.rejects(client.create('/n/v1/task/', {}), (error) => {
		assert.ok(error instanceof NodeApiError);
		assert.equal(error.httpCode, '400');
		assert.match(error.message, /REPRESENTATION_MISSING_REQUIRED_FIELD owner/);
		assert.match(error.description, /POST \/n\/v1\/task\//);
		return true;
	});
});

test('a 404 says it may mean a missing permission', async () => {
	const { api: client } = api({});
	await assert.rejects(client.read('/n/v1/task/', 'gone'), (error) => {
		assert.equal(httpStatus(error), 404);
		assert.match(error.description, /permission/);
		return true;
	});
	assert.equal(await client.readIfExists('/n/v1/task/', 'gone'), undefined);
	await client.deleteIfExists('/n/v1/task/', 'gone');
});

test('merge reads, applies the changes and sends the whole representation', async () => {
	const { api: client, calls } = api({
		'GET /n/v1/project/p': {
			body: {
				urn: 'p',
				name: 'Old',
				dueTimestamp: '2026-12-01T00:00:00.000',
				owner: { urn: 'co' },
			},
		},
		'PUT /n/v1/project/p': { status: 202, body: {} },
	});
	await client.merge('/n/v1/project/', 'p', { name: 'New' });
	const put = calls.find((call) => call.method === 'PUT');
	assert.deepEqual(put.body, {
		urn: 'p',
		name: 'New',
		dueTimestamp: '2026-12-01T00:00:00.000',
		owner: { urn: 'co' },
	});
});

test('the client context is read once', async () => {
	const { api: client, calls } = api({
		'GET /n/v1/clientcontext': { body: { company: { urn: 'co' }, client: { urn: 'cl' } } },
	});
	assert.equal(await client.defaultCompany(), 'co');
	assert.equal((await client.clientContext()).client.urn, 'cl');
	assert.equal(calls.length, 1);
});

test('only URLs on the API’s own origin are followed with the token', () => {
	const { api: client } = api({});
	assert.equal(client.isOwnUrl('/n/v1/companies?after=2'), true);
	assert.equal(client.isOwnUrl('https://api.example.test/n/v1/companies'), true);
	assert.equal(client.isOwnUrl('https://evil.example/n/v1/companies'), false);
});
