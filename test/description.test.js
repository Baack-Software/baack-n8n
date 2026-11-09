'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { NodeHelpers } = require('n8n-workflow');

const { Baack } = require('../dist/nodes/Baack/Baack.node');
const { BaackTrigger } = require('../dist/nodes/BaackTrigger/BaackTrigger.node');
const { NODE } = require('./helpers');

const description = new Baack().description;
const resources = description.properties
	.find((p) => p.name === 'resource')
	.options.map((o) => o.value);

/** Every resource with each of its operations. */
const combinations = resources.flatMap((resource) => {
	const operation = description.properties.find(
		(p) => p.name === 'operation' && p.displayOptions?.show?.resource?.includes(resource),
	);
	assert.ok(operation, `${resource} has operations`);
	return operation.options.map((o) => ({ resource, operation: o.value }));
});

test('every resource and operation resolves its parameters, with no two visible under one name', () => {
	assert.ok(combinations.length > 50);
	for (const values of combinations) {
		const node = { ...NODE, parameters: values };
		const parameters = NodeHelpers.getNodeParameters(
			description.properties,
			values,
			true,
			false,
			node,
		);
		assert.ok(parameters, `${values.resource}/${values.operation}`);
		const visible = description.properties.filter((p) =>
			NodeHelpers.displayParameter(parameters, p, node, description),
		);
		const names = visible.map((p) => p.name);
		assert.deepEqual(
			names,
			[...new Set(names)],
			`${values.resource}/${values.operation} shows ${names.join(', ')}`,
		);
	}
});

test('every operation reaches a handler', async () => {
	for (const values of combinations) {
		const ctx = {
			getInputData: () => [{ json: {} }],
			getNode: () => NODE,
			getNodeParameter: (name, _i, fallback) => (name in values ? values[name] : fallback),
			getTimezone: () => 'UTC',
			continueOnFail: () => true,
			getCredentials: async () => ({ token: 't', baseUrl: 'https://api.example.test' }),
			helpers: {
				httpRequestWithAuthentication: async () => ({
					statusCode: 418,
					headers: {},
					body: { apiCode: 'BAD_REQUEST' },
				}),
			},
		};
		const [[item]] = await new Baack().execute.call(ctx);
		assert.doesNotMatch(
			String(item.json.error ?? ''),
			/Unknown/,
			`${values.resource}/${values.operation}`,
		);
	}
});

test('the trigger resolves its parameters in both subscription modes', () => {
	const trigger = new BaackTrigger().description;
	for (const subscription of ['automatic', 'existing']) {
		const node = { ...NODE, parameters: { subscription } };
		const parameters = NodeHelpers.getNodeParameters(
			trigger.properties,
			{ subscription },
			true,
			false,
			node,
		);
		const visible = trigger.properties.filter((p) =>
			NodeHelpers.displayParameter(parameters, p, node, trigger),
		);
		const names = visible.map((p) => p.name);
		assert.deepEqual(names, [...new Set(names)], subscription);
		assert.ok(names.includes('subjects'));
	}
});
