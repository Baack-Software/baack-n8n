'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { taskUpdateBody, changeList, taskProblems } = require('../dist/nodes/Baack/resources/task');
const { simplifyEntity } = require('../dist/nodes/Baack/resources/content');
const { priceLine } = require('../dist/nodes/Baack/resources/invoice');
const { initials, simplifyIdentity } = require('../dist/nodes/Baack/resources/people');

const TASK = {
	urn: 't1',
	url: '/n/v1/task/t1',
	owner: { urn: 'co', url: '/n/v1/company/co' },
	status: 'PENDING',
	priority: 'LOW',
	title: 'Call back',
	description: 'About the quote',
	dueTimestamp: '2026-12-01T09:00:00.000',
	assignee: { urn: 'id-1', url: '' },
	project: { urn: '', url: '/n/v1/project/' },
	workflowStage: null,
	blockedBy: [{ urn: 't0', url: '' }],
	blocking: [],
	associatedTasks: [],
	associatedEntities: [{ urn: 'e1', url: '' }],
	associatedIdentities: [],
	associatedCompanies: [],
};

test('a task update sends the whole task with the change, as links of URNs', () => {
	const body = taskUpdateBody(TASK, { status: 'IN_PROGRESS', identityForLogs: { urn: 'me' } });
	assert.deepEqual(body, {
		urn: 't1',
		owner: { urn: 'co' },
		status: 'IN_PROGRESS',
		priority: 'LOW',
		title: 'Call back',
		description: 'About the quote',
		blockedBy: [{ urn: 't0' }],
		blocking: [],
		associatedTasks: [],
		associatedEntities: [{ urn: 'e1' }],
		associatedIdentities: [],
		associatedCompanies: [],
		assignee: { urn: 'id-1' },
		dueTimestamp: '2026-12-01T09:00:00.000',
		identityForLogs: { urn: 'me' },
	});
});

test('a null change clears a link or the due date; an empty link from the API is left out', () => {
	const body = taskUpdateBody(TASK, { assignee: null, dueTimestamp: null, project: { urn: 'p1' } });
	assert.equal(body.assignee, null);
	assert.equal(body.dueTimestamp, null);
	assert.deepEqual(body.project, { urn: 'p1' });
	assert.equal('workflowStage' in body, false);
});

test('relations are added and removed against the list as it is', () => {
	assert.deepEqual(changeList([{ urn: 'a' }, { urn: 'b' }], ['c', 'a'], ['b']), [
		{ urn: 'a' },
		{ urn: 'c' },
	]);
});

test('the task rules the API enforces are checked before sending', () => {
	assert.deepEqual(taskProblems({ title: 'x' }, true), []);
	assert.match(taskProblems({ title: '  ' }, true)[0], /needs a title/);
	assert.match(taskProblems({ title: 'x'.repeat(1025) }, false)[0], /longer than 1024/);
	assert.match(
		taskProblems({ urn: 't1', blockedBy: [{ urn: 't1' }] }, false)[0],
		/cannot block itself/,
	);
	assert.match(
		taskProblems({ blockedBy: [{ urn: 'a' }], blocking: [{ urn: 'a' }] }, false)[0],
		/both block/,
	);
});

test('an entity’s content is transposed into values by item name, in sort order', () => {
	const simple = simplifyEntity({
		urn: 'e1',
		name: 'company-1/content/pricing',
		language: 'en-GB',
		variant: '',
		status: 'PUBLISHED',
		texts: [
			{ name: 'feature', value: 'Second', sortOrder: 1 },
			{ name: 'title', value: 'Pricing', sortOrder: 0 },
			{ name: 'feature', value: 'First', sortOrder: 0 },
		],
		money: [
			{
				name: 'price',
				currencyCode: 'GBP',
				unitValue: 1500,
				formattedValue: '£15.00',
				sortOrder: 0,
			},
		],
		links: [{ name: 'cta', href: '/buy', text: 'Buy', sortOrder: 0 }],
		references: [{ name: 'footer', entityReference: { urn: 'e9' }, sortOrder: 0 }],
		alternativeLanguages: [{ urn: 'e2', language: 'de-DE' }],
	});
	assert.equal(simple.path, '/pricing');
	assert.deepEqual(simple.content.title, ['Pricing']);
	assert.deepEqual(simple.content.feature, ['First', 'Second']);
	assert.deepEqual(simple.content.price, [
		{ currencyCode: 'GBP', unitValue: 1500, formattedValue: '£15.00' },
	]);
	assert.deepEqual(simple.content.cta, [{ href: '/buy', text: 'Buy', rel: '', lang: '' }]);
	assert.deepEqual(simple.content.footer, ['e9']);
	assert.deepEqual(simple.alternativeLanguages, [{ urn: 'e2', language: 'de-DE' }]);
});

test('an invoice line is priced as the CRM prices it: gross, less discount, then tax on the net', () => {
	assert.deepEqual(
		priceLine({
			quantity: 3,
			unitPrice: 19.99,
			currencyCode: 'GBP',
			discountRate: 10,
			taxRate: 20,
			taxable: true,
		}),
		{
			unit: 1999,
			discount: 600,
			price: 5397,
			tax: 1079,
		},
	);
	assert.equal(
		priceLine({ quantity: 1, unitPrice: 100, currencyCode: 'GBP', taxRate: 20, taxable: false })
			.tax,
		0,
	);
	assert.equal(
		priceLine({ quantity: 2, unitPrice: 500, currencyCode: 'JPY', taxable: false }).price,
		1000,
	);
});

test('a contact’s label is their initials, never their name', () => {
	assert.equal(initials('jane', 'smith'), 'J.S.');
	assert.equal(initials('Prince'), 'P.');
});

test('a contact is simplified to who they are and how to reach them', () => {
	assert.deepEqual(
		simplifyIdentity({
			urn: 'id-1',
			label: 'J.S.',
			owner: { urn: 'co' },
			persons: [{ urn: 'p', names: [{ urn: 'n', givenName: 'Jane', familyName: 'Smith' }] }],
			emails: [{ urn: 'm', email: 'jane@example.com' }],
			telephones: [{ urn: 't', number: '+44 20 0000 0000' }],
			companies: [{ urn: 'c1' }, { urn: '' }],
		}),
		{
			urn: 'id-1',
			name: 'Jane Smith',
			givenName: 'Jane',
			familyName: 'Smith',
			email: 'jane@example.com',
			telephone: '+44 20 0000 0000',
			companies: ['c1'],
			owner: 'co',
		},
	);
});
