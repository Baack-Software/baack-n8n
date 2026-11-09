'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { NodeApiError } = require('n8n-workflow');

const { Baack } = require('../dist/nodes/Baack/Baack.node');
const { NODE, fakeApi } = require('./helpers');

/** Runs the node on one input item with these parameters against a fake API. */
async function run(params, routes, { continueOnFail = false } = {}) {
	const fake = fakeApi({
		'GET /n/v1/clientcontext': { body: { company: { urn: 'co' }, client: { urn: 'cl' } } },
		...routes,
	});
	const ctx = {
		getInputData: () => [{ json: {} }],
		getNode: () => NODE,
		getNodeParameter: (name, _i, fallback, options) => {
			const value = name in params ? params[name] : fallback;
			return options?.extractValue && value && typeof value === 'object' && 'value' in value
				? value.value
				: value;
		},
		getTimezone: () => 'Europe/London',
		continueOnFail: () => continueOnFail,
		getCredentials: async () => ({ token: 't', baseUrl: 'https://api.example.test' }),
		helpers: { httpRequestWithAuthentication: async (_type, options) => fake.send(options) },
	};
	const [items] = await new Baack().execute.call(ctx);
	return { json: items.map((item) => item.json), calls: fake.calls };
}

const writes = (calls) => calls.filter((call) => call.method !== 'GET');

test('a task is created for the API client’s company, its due date in UTC', async () => {
	const { json, calls } = await run(
		{
			resource: 'task',
			operation: 'create',
			owner: { mode: 'list', value: '' },
			title: 'Welcome the customer',
			additionalFields: { dueTimestamp: '2026-07-01T09:00:00', blockedBy: 't0, t9', actor: 'me' },
		},
		{ 'POST /n/v1/task/': (options) => ({ status: 201, body: { urn: 't1', ...options.body } }) },
	);
	const [post] = writes(calls);
	assert.deepEqual(post.body.owner, { urn: 'co' });
	assert.equal(post.body.status, 'PENDING');
	assert.equal(post.body.dueTimestamp, '2026-07-01T08:00:00.000');
	assert.deepEqual(post.body.blockedBy, [{ urn: 't0' }, { urn: 't9' }]);
	assert.deepEqual(post.body.identityForLogs, { urn: 'me' });
	assert.equal(json[0].urn, 't1');
});

test('a task update adds a blocker to the list as it is, and keeps everything else', async () => {
	const { calls } = await run(
		{
			resource: 'task',
			operation: 'update',
			urn: 't1',
			updateFields: { status: 'BLOCKED', clear: ['assignee'] },
			relations: { add: [{ relation: 'blockedBy', urns: 't5' }] },
			options: {},
		},
		{
			'GET /n/v1/task/t1': {
				body: {
					urn: 't1',
					owner: { urn: 'co' },
					status: 'PENDING',
					priority: 'HIGH',
					title: 'Quote',
					description: '',
					assignee: { urn: 'id-1' },
					blockedBy: [{ urn: 't0' }],
				},
			},
			'PUT /n/v1/task/t1': (options) => ({ status: 202, body: options.body }),
		},
	);
	const [put] = writes(calls);
	assert.equal(put.body.status, 'BLOCKED');
	assert.equal(put.body.priority, 'HIGH');
	assert.equal(put.body.assignee, null);
	assert.deepEqual(put.body.blockedBy, [{ urn: 't0' }, { urn: 't5' }]);
});

test('a task that would block itself is refused before anything is written', async () => {
	await assert.rejects(
		run(
			{
				resource: 'task',
				operation: 'update',
				urn: 't1',
				updateFields: {},
				relations: { add: [{ relation: 'blocking', urns: 't1' }] },
			},
			{
				'GET /n/v1/task/t1': {
					body: {
						urn: 't1',
						owner: { urn: 'co' },
						status: 'PENDING',
						priority: 'NONE',
						title: 'x',
					},
				},
			},
		),
		/cannot block itself/,
	);
});

test('Get Many tasks reads each task found and filters them', async () => {
	const { json } = await run(
		{
			resource: 'task',
			operation: 'getAll',
			owner: { value: 'co2' },
			returnAll: true,
			filters: { openOnly: true },
		},
		{
			'POST /n/v1/search/': {
				body: {
					urn: 's',
					status: 'FULL_RESULT',
					items: [
						{ urn: 'a', type: 'TASK' },
						{ urn: 'b', type: 'TASK' },
						{ urn: 'x', type: 'IDENTITY' },
					],
				},
			},
			'GET /n/v1/task/a': { body: { urn: 'a', status: 'COMPLETED' } },
			'GET /n/v1/task/b': { body: { urn: 'b', status: 'IN_PROGRESS' } },
		},
	);
	assert.deepEqual(
		json.map((task) => task.urn),
		['b'],
	);
});

test('converting a lead makes an open deal from it, then marks the lead converted', async () => {
	const lead = {
		urn: 'l1',
		owner: { urn: 'co' },
		title: 'Website enquiry',
		contactIdentity: { urn: 'id-1' },
		contactCompany: { urn: '' },
		assignee: { urn: 'rep' },
		targetValue: { currencyCode: 'GBP', unitValue: 500000 },
		status: 'NEW',
		outcome: 'IN_PROGRESS',
	};
	const { json, calls } = await run(
		{
			resource: 'lead',
			operation: 'convert',
			urn: 'l1',
			convertOptions: { companyName: 'Acme Ltd', workflowStage: 'stage-1' },
		},
		{
			'GET /n/v1/lead/l1': [
				{ body: lead },
				{ body: lead },
				{ body: { ...lead, outcome: 'CONVERTED' } },
			],
			'POST /n/v1/company/': { status: 201, body: { urn: 'acme', name: 'Acme Ltd' } },
			'POST /n/v1/deal/': (options) => ({ status: 201, body: { urn: 'd1', ...options.body } }),
			'PUT /n/v1/lead/l1': { status: 202, body: {} },
		},
	);
	const [company, deal, update] = writes(calls);
	assert.deepEqual(company.body, { owner: { urn: 'co' }, name: 'Acme Ltd' });
	assert.deepEqual(deal.body.contactCompanies, [{ urn: 'acme' }]);
	assert.deepEqual(deal.body.contactIdentities, [{ urn: 'id-1' }]);
	assert.deepEqual(deal.body.leadSource, { urn: 'l1' });
	assert.deepEqual(deal.body.workflowStage, { urn: 'stage-1' });
	assert.deepEqual(deal.body.targetValue, { currencyCode: 'GBP', unitValue: 500000 });
	assert.equal(deal.body.outcome, 'OPEN');
	assert.equal(update.body.outcome, 'CONVERTED');
	assert.equal(update.body.status, 'QUALIFIED');
	assert.deepEqual(update.body.contactCompany, { urn: 'acme' });
	assert.equal(json[0].deal.urn, 'd1');
});

test('a contact whose email is refused is removed again, and the refusal reported', async () => {
	const { calls } = await run(
		{
			resource: 'contact',
			operation: 'create',
			owner: { value: '' },
			givenName: 'Jane',
			additionalFields: { familyName: 'Smith', email: 'bad' },
		},
		{
			'POST /n/v1/identity/': { status: 201, body: { urn: 'id-1' } },
			'POST /n/v1/person/': { status: 201, body: { urn: 'p1' } },
			'POST /n/v1/personname/': { status: 201, body: { urn: 'n1' } },
			'POST /n/v1/email/': {
				status: 400,
				body: { apiCode: 'INVALID_REPRESENTATION', detail: 'email' },
			},
			'DELETE /n/v1/identity/id-1': { status: 202, body: '' },
		},
		{ continueOnFail: true },
	).then((result) => {
		assert.match(result.json[0].error, /INVALID_REPRESENTATION email/);
		return result;
	});
	const identity = calls.find((call) => call.key === 'POST /n/v1/identity/');
	assert.equal(identity.body.label, 'J.S.');
	assert.ok(calls.some((call) => call.key === 'DELETE /n/v1/identity/id-1'));
});

test('Set Item creates a missing item, changes a different one, and leaves an equal one alone', async () => {
	const entity = {
		urn: 'e1',
		language: 'en-GB',
		variant: '',
		texts: [{ urn: 'i1', name: 'title', sortOrder: 0, value: 'Hello' }],
	};
	const routes = {
		'GET /n/v1/entity/e1': { body: entity },
		'GET /v/v1/entityview/e1': { body: entity },
		'POST /n/v1/textitem/': (options) => ({ status: 201, body: { urn: 'i2', ...options.body } }),
		'PUT /n/v1/textitem/i1': (options) => ({ status: 202, body: { urn: 'i1b', ...options.body } }),
	};
	const base = {
		resource: 'entity',
		operation: 'setItem',
		urn: 'e1',
		itemType: 'text',
		sortOrder: 0,
	};

	const same = await run({ ...base, itemName: 'title', textValue: 'Hello' }, routes);
	assert.equal(same.json[0].action, 'unchanged');
	assert.equal(writes(same.calls).length, 0);

	const changed = await run({ ...base, itemName: 'title', textValue: 'Hi' }, routes);
	assert.equal(changed.json[0].action, 'updated');
	assert.deepEqual(writes(changed.calls)[0].body, {
		value: 'Hi',
		name: 'title',
		sortOrder: 0,
		entity: { urn: 'e1' },
		urn: 'i1',
	});
	assert.deepEqual(changed.calls.find((call) => call.path === '/v/v1/entityview/e1').qs, {
		language: 'en-GB',
		variant: '',
		version: 'LATEST',
	});

	const created = await run({ ...base, itemName: 'subtitle', textValue: 'New' }, routes);
	assert.equal(created.json[0].action, 'created');
	assert.equal(writes(created.calls)[0].key, 'POST /n/v1/textitem/');
});

test('an API refusal fails the node with Baack’s detail, tied to the item', async () => {
	await assert.rejects(
		run({ resource: 'project', operation: 'get', urn: 'nope' }, {}),
		(error) =>
			error instanceof NodeApiError && error.httpCode === '404' && error.context.itemIndex === 0,
	);
});

test('an invoice line is priced in minor units in the invoice’s currency', async () => {
	const { calls } = await run(
		{
			resource: 'invoice',
			operation: 'addLine',
			urn: 'inv',
			description: 'Design',
			quantity: 2,
			unitPrice: 150,
			lineFields: { taxRate: 20 },
		},
		{
			'GET /n/v1/paymentinvoice/inv': {
				body: { urn: 'inv', currencyCode: 'EUR', lines: [{ lineNumber: 1 }, { lineNumber: 2 }] },
			},
			'POST /n/v1/invoiceline/': (options) => ({ status: 201, body: options.body }),
		},
	);
	const [line] = writes(calls);
	assert.equal(line.body.lineNumber, 3);
	assert.equal(line.body.unitPrice, 150);
	assert.deepEqual(line.body.price, { currencyCode: 'EUR', unitValue: 30000 });
	assert.deepEqual(line.body.tax, { currencyCode: 'EUR', unitValue: 6000 });
	assert.equal(line.body.taxability, 'TAXABLE');
});
