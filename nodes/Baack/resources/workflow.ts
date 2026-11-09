import type { IncludeScope } from '@baack-software/baack-ts-client';
import type { IDataObject, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { Endpoint } from '../shared/endpoints';
import { urnList } from '../shared/values';
import {
	limitOf,
	ownerField,
	ownerUrn,
	returnAllAndLimit,
	show,
	urnField,
	urnsField,
	type OperationHandler,
} from './common';
import { listOwned, urnParameter } from './records';

const W = 'workflow';
const S = 'search';

export const workflowProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [W] } },
		options: [
			{
				name: 'Get',
				value: 'get',
				description: 'Get a workflow and its stages',
				action: 'Get a workflow',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				description: "List a company's workflows (task workflows and sales pipelines)",
				action: 'Get many workflows',
			},
		],
		default: 'get',
	},
	ownerField(W, ['getAll']),
	urnField(W, ['get'], 'Workflow URN'),
	...returnAllAndLimit(W, ['getAll']),
];

const SCOPES: { name: string; value: IncludeScope }[] = [
	{ name: 'API Client', value: 'API_CLIENT' },
	{ name: 'Company', value: 'COMPANY' },
	{ name: 'Deal', value: 'DEAL' },
	{ name: 'Entity', value: 'ENTITY' },
	{ name: 'Entity List', value: 'ENTITY_LIST' },
	{ name: 'Group Membership', value: 'GROUP_MEMBERSHIP' },
	{ name: 'Identity', value: 'IDENTITY' },
	{ name: 'Lead', value: 'LEAD' },
	{ name: 'Payment Invoice', value: 'PAYMENT_INVOICE' },
	{ name: 'Permission', value: 'PERMISSION' },
	{ name: 'Project', value: 'PROJECT' },
	{ name: 'Task', value: 'TASK' },
	{ name: 'Webhook Subscription', value: 'WEBHOOK_SUBSCRIPTION' },
	{ name: 'Webhook Trigger', value: 'WEBHOOK_TRIGGER' },
	{ name: 'Workflow', value: 'WORKFLOW' },
];

export const searchProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [S] } },
		options: [
			{
				name: 'Search',
				value: 'search',
				description: "Find a company's records of the chosen kinds",
				action: 'Search records',
			},
		],
		default: 'search',
	},
	ownerField(S, ['search']),
	{
		displayName: 'Kinds',
		name: 'scopes',
		type: 'multiOptions',
		options: SCOPES,
		required: true,
		default: ['TASK'],
		description: 'The kinds of record to find',
		displayOptions: show(S, ['search']),
	},
	...returnAllAndLimit(S, ['search']),
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show(S, ['search']),
		options: [
			{
				displayName: 'Order',
				name: 'order',
				type: 'options',
				options: [
					{ name: 'As Found', value: 'UNDEFINED' },
					{ name: 'By Name', value: 'NAME' },
				],
				default: 'UNDEFINED',
			},
			urnsField(
				'Related To Entity URNs',
				'entities',
				"Only what is related to these content entities: their tasks and the people related to them (author, contributors and their tasks' assignees)",
			),
		],
	},
];

export const executeWorkflow: OperationHandler = async function (this, api, operation, i) {
	if (operation === 'get') return api.read<IDataObject>(Endpoint.WORKFLOW, urnParameter(this, i));
	if (operation === 'getAll') {
		return listOwned(
			api,
			Endpoint.WORKFLOW,
			'WORKFLOW',
			await ownerUrn.call(this, api, i),
			limitOf.call(this, i),
		);
	}
	throw new NodeOperationError(this.getNode(), `Unknown workflow operation "${operation}"`, {
		itemIndex: i,
	});
};

export const executeSearch: OperationHandler = async function (this, api, operation, i) {
	if (operation !== 'search') {
		throw new NodeOperationError(this.getNode(), `Unknown search operation "${operation}"`, {
			itemIndex: i,
		});
	}
	const scopes = this.getNodeParameter('scopes', i) as IncludeScope[];
	if (scopes.length === 0) {
		throw new NodeOperationError(this.getNode(), 'Choose at least one kind of record to find', {
			itemIndex: i,
		});
	}
	const options = this.getNodeParameter('options', i, {}) as IDataObject;
	const entities = urnList(options.entities);
	const items = await api.search(
		{
			owner: await ownerUrn.call(this, api, i),
			scopes,
			...(entities.length ? { context: { entities: entities.map((urn) => ({ urn })) } } : {}),
			...(options.order === 'NAME' ? { order: 'NAME' as const } : {}),
		},
		{ max: limitOf.call(this, i) },
	);
	return items as unknown as IDataObject[];
};
