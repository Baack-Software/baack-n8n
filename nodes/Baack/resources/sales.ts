import type { Lead, Money } from '@baack-software/baack-ts-client';
import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { Endpoint } from '../shared/endpoints';
import { nowTimestamp, ref, refs, urnOf } from '../shared/values';
import {
	CURRENCY_FIELD,
	limitOf,
	money,
	ownerField,
	ownerUrn,
	pickerField,
	returnAllAndLimit,
	show,
	timestamp,
	urnField,
	urnsField,
	type OperationHandler,
} from './common';
import { listOwned, removed, urnParameter } from './records';

const LEAD = 'lead';
const DEAL = 'deal';

const LEAD_SOURCES = [
	{ name: 'Ads', value: 'ADS' },
	{ name: 'Call', value: 'CALL' },
	{ name: 'Email', value: 'EMAIL' },
	{ name: 'Event', value: 'EVENT' },
	{ name: 'Referral', value: 'REFERRAL' },
	{ name: 'Social', value: 'SOCIAL' },
	{ name: 'Unknown', value: 'UNKNOWN' },
	{ name: 'Website', value: 'WEBSITE' },
];

const crudOperations = (
	resource: string,
	noun: string,
	extra: { name: string; value: string; description: string; action: string }[],
) => ({
	displayName: 'Operation',
	name: 'operation',
	type: 'options' as const,
	noDataExpression: true,
	displayOptions: { show: { resource: [resource] } },
	options: [
		{
			name: 'Create',
			value: 'create',
			description: `Create a ${noun}`,
			action: `Create a ${noun}`,
		},
		{
			name: 'Delete',
			value: 'delete',
			description: `Delete a ${noun}`,
			action: `Delete a ${noun}`,
		},
		{ name: 'Get', value: 'get', description: `Get a ${noun}`, action: `Get a ${noun}` },
		{
			name: 'Get Many',
			value: 'getAll',
			description: `List a company's ${noun}s`,
			action: `Get many ${noun}s`,
		},
		{
			name: 'Update',
			value: 'update',
			description: `Change a ${noun}`,
			action: `Update a ${noun}`,
		},
		...extra,
	].sort((a, b) => a.name.localeCompare(b.name)),
	default: 'create',
});

const TARGET_VALUE: INodeProperties = {
	displayName: 'Target Value',
	name: 'targetValue',
	type: 'number',
	typeOptions: { numberPrecision: 2 },
	default: 0,
	description: 'The expected value, in the currency’s major units (pounds, not pence)',
};

const leadFields = (withTitle: boolean): INodeProperties[] => [
	pickerField('Assignee Name or ID', 'assignee', 'getIdentities'),
	{
		displayName: 'Closed Reason',
		name: 'closedReason',
		type: 'string',
		default: '',
		description: 'Why the lead was closed (up to 1024 characters)',
	},
	{ displayName: 'Contact Company URN', name: 'contactCompany', type: 'string', default: '' },
	{
		displayName: 'Contact Identity URN',
		name: 'contactIdentity',
		type: 'string',
		default: '',
		description: 'The person to contact: create one with Contact > Create',
	},
	CURRENCY_FIELD,
	{
		displayName: 'Entity URN',
		name: 'entity',
		type: 'string',
		default: '',
		description: 'A content entity about the lead',
	},
	{
		displayName: 'Outcome',
		name: 'outcome',
		type: 'options',
		options: [
			{ name: 'Closed', value: 'CLOSED' },
			{ name: 'Converted', value: 'CONVERTED' },
			{ name: 'In Progress', value: 'IN_PROGRESS' },
		],
		default: 'IN_PROGRESS',
	},
	{
		displayName: 'Source',
		name: 'source',
		type: 'options',
		options: LEAD_SOURCES,
		default: 'WEBSITE',
	},
	{
		displayName: 'Status',
		name: 'status',
		type: 'options',
		options: [
			{ name: 'Contacted', value: 'CONTACTED' },
			{ name: 'New', value: 'NEW' },
			{ name: 'Qualified', value: 'QUALIFIED' },
		],
		default: 'NEW',
	},
	TARGET_VALUE,
	...(withTitle
		? [{ displayName: 'Title', name: 'title', type: 'string', default: '' } as INodeProperties]
		: []),
];

const DEAL_OUTCOMES = [
	{ name: 'Lost', value: 'LOST' },
	{ name: 'Open', value: 'OPEN' },
	{ name: 'Won', value: 'WON' },
];

const dealFields = (withTitle: boolean): INodeProperties[] => [
	pickerField('Assignee Name or ID', 'assignee', 'getIdentities'),
	{
		displayName: 'Close Date',
		name: 'closeTimestamp',
		type: 'dateTime',
		default: '',
		description: 'When the deal closed',
	},
	urnsField('Contact Company URNs', 'contactCompanies', 'The customer companies'),
	urnsField(
		'Contact Identity URNs',
		'contactIdentities',
		'The people at the customer (set on create only: the API ignores them on update)',
	),
	CURRENCY_FIELD,
	{
		displayName: 'Entity URN',
		name: 'entity',
		type: 'string',
		default: '',
		description: 'A content entity about the deal',
	},
	{
		displayName: 'Lead URN',
		name: 'leadSource',
		type: 'string',
		default: '',
		description: 'The lead the deal came from',
	},
	{
		displayName: 'Lost Reason',
		name: 'lostReason',
		type: 'string',
		default: '',
		description: 'Why the deal was lost (up to 1024 characters)',
	},
	{
		displayName: 'Outcome',
		name: 'outcome',
		type: 'options',
		options: DEAL_OUTCOMES,
		default: 'OPEN',
	},
	pickerField('Pipeline Stage Name or ID', 'workflowStage', 'getWorkflowStages'),
	{
		displayName: 'Probability',
		name: 'probability',
		type: 'number',
		typeOptions: { minValue: 0, maxValue: 100 },
		default: 50,
		description: 'The chance of winning the deal, 0 to 100',
	},
	{ displayName: 'Target Close Date', name: 'targetCloseTimestamp', type: 'dateTime', default: '' },
	TARGET_VALUE,
	...(withTitle
		? [{ displayName: 'Title', name: 'title', type: 'string', default: '' } as INodeProperties]
		: []),
];

export const salesProperties: INodeProperties[] = [
	crudOperations(LEAD, 'lead', [
		{
			name: 'Convert to Deal',
			value: 'convert',
			description: 'Create an open deal from a lead, then mark the lead converted',
			action: 'Convert a lead to a deal',
		},
	]),
	crudOperations(DEAL, 'deal', [
		{
			name: 'Set Outcome',
			value: 'setOutcome',
			description: 'Win, lose or reopen a deal',
			action: 'Set the outcome of a deal',
		},
	]),

	ownerField(LEAD, ['create', 'getAll']),
	ownerField(DEAL, ['create', 'getAll']),
	urnField(LEAD, ['get', 'delete', 'update', 'convert'], 'Lead URN'),
	urnField(DEAL, ['get', 'delete', 'update', 'setOutcome'], 'Deal URN'),
	{
		displayName: 'Title',
		name: 'title',
		type: 'string',
		required: true,
		default: '',
		displayOptions: { show: { resource: [LEAD, DEAL], operation: ['create'] } },
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show(LEAD, ['create']),
		options: leadFields(false),
	},
	{
		displayName: 'Update Fields',
		name: 'updateFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show(LEAD, ['update']),
		options: leadFields(true),
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show(DEAL, ['create']),
		options: dealFields(false),
	},
	{
		displayName: 'Update Fields',
		name: 'updateFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show(DEAL, ['update']),
		options: dealFields(true),
	},

	// Convert
	{
		displayName: 'Options',
		name: 'convertOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show(LEAD, ['convert']),
		options: [
			{
				displayName: 'Company Name',
				name: 'companyName',
				type: 'string',
				default: '',
				description:
					"For a lead without a contact company: make a company with this name, owned by the lead's owner, and link it to the lead and the deal",
			},
			pickerField('Pipeline Stage Name or ID', 'workflowStage', 'getWorkflowStages', {
				description:
					'The stage the deal starts at, usually its pipeline’s first. Choose from the list, or specify a URN using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			}),
			{
				displayName: 'Deal Title',
				name: 'title',
				type: 'string',
				default: '',
				description: "Default: the lead's title",
			},
		],
	},

	// Set outcome
	{
		displayName: 'Outcome',
		name: 'outcome',
		type: 'options',
		options: [
			{ name: 'Lost', value: 'LOST' },
			{ name: 'Reopened', value: 'OPEN' },
			{ name: 'Won', value: 'WON' },
		],
		default: 'WON',
		description: 'Won or lost closes the deal now; reopening clears its close date and lost reason',
		displayOptions: show(DEAL, ['setOutcome']),
	},
	{
		displayName: 'Lost Reason',
		name: 'lostReason',
		type: 'string',
		default: '',
		displayOptions: { show: { resource: [DEAL], operation: ['setOutcome'], outcome: ['LOST'] } },
	},

	...returnAllAndLimit(LEAD, ['getAll']),
	...returnAllAndLimit(DEAL, ['getAll']),
];

// ==========================================
// EXECUTION
// ==========================================

const LINKS = [
	'assignee',
	'contactIdentity',
	'contactCompany',
	'entity',
	'leadSource',
	'workflowStage',
];
const TEXTS = ['title', 'source', 'status', 'outcome', 'closedReason', 'lostReason'];
const DATES: Record<string, string> = {
	closeTimestamp: 'Close Date',
	targetCloseTimestamp: 'Target Close Date',
};

/** A lead's or deal's fields from a collection, as the API takes them. `current` gives the currency for a new value. */
function salesChanges(
	this: IExecuteFunctions,
	fields: IDataObject,
	i: number,
	current?: { targetValue?: Money | null },
) {
	const changes: IDataObject = {};
	for (const field of TEXTS)
		if (typeof fields[field] === 'string' && fields[field] !== '') changes[field] = fields[field];
	for (const field of LINKS)
		if (typeof fields[field] === 'string' && fields[field].trim())
			changes[field] = ref(fields[field] as string);
	for (const field of ['contactCompanies', 'contactIdentities'])
		if (fields[field] !== undefined) changes[field] = refs(fields[field]);
	for (const [field, label] of Object.entries(DATES)) {
		if (fields[field]) changes[field] = timestamp.call(this, fields[field], i, label);
	}
	if (typeof fields.probability === 'number') changes.probability = fields.probability;
	if (typeof fields.targetValue === 'number') {
		const currency = fields.currencyCode ?? current?.targetValue?.currencyCode ?? 'GBP';
		changes.targetValue = money.call(
			this,
			fields.targetValue,
			currency,
			i,
		) as unknown as IDataObject;
	}
	return changes;
}

export const executeSales: OperationHandler = async function (this, api, operation, i) {
	const resource = this.getNodeParameter('resource', i) as string;
	const endpoint = resource === LEAD ? Endpoint.LEAD : Endpoint.DEAL;
	const scope = resource === LEAD ? 'LEAD' : 'DEAL';

	if (operation === 'get') return api.read<IDataObject>(endpoint, urnParameter(this, i));
	if (operation === 'delete') return removed(api, endpoint, urnParameter(this, i));
	if (operation === 'getAll')
		return listOwned(
			api,
			endpoint,
			scope,
			await ownerUrn.call(this, api, i),
			limitOf.call(this, i),
		);

	if (operation === 'create') {
		const fields = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
		const body: IDataObject = {
			owner: ref(await ownerUrn.call(this, api, i)),
			...(resource === DEAL
				? { outcome: 'OPEN', contactCompanies: [], contactIdentities: [], invoices: [] }
				: {}),
			...salesChanges.call(this, fields, i),
			title: this.getNodeParameter('title', i) as string,
		};
		return api.create<IDataObject>(endpoint, body);
	}

	if (operation === 'update') {
		const target = urnParameter(this, i);
		const fields = this.getNodeParameter('updateFields', i, {}) as IDataObject;
		const current = await api.read<IDataObject & { targetValue?: Money | null }>(endpoint, target);
		const changes = salesChanges.call(this, fields, i, current);
		await api.update(endpoint, target, { ...current, ...changes, urn: target });
		return api.read<IDataObject>(endpoint, target);
	}

	if (operation === 'convert') {
		const lead = await api.read<Lead>(Endpoint.LEAD, urnParameter(this, i));
		const owner = urnOf(lead.owner);
		if (!owner)
			throw new NodeOperationError(this.getNode(), `Lead ${lead.urn} has no owner`, {
				itemIndex: i,
			});
		const options = this.getNodeParameter('convertOptions', i, {}) as IDataObject;
		const name = typeof options.companyName === 'string' ? options.companyName.trim() : '';
		const leadCompany = urnOf(lead.contactCompany);
		const company =
			!leadCompany && name
				? await api.create<IDataObject>(Endpoint.COMPANY, { owner: ref(owner), name })
				: undefined;
		const companyUrn = leadCompany ?? urnOf(company);
		const contact = urnOf(lead.contactIdentity);
		const assignee = urnOf(lead.assignee);
		const deal = await api.create<IDataObject>(Endpoint.DEAL, {
			owner: ref(owner),
			title: (typeof options.title === 'string' && options.title.trim()) || lead.title,
			contactCompanies: companyUrn ? [ref(companyUrn)] : [],
			contactIdentities: contact ? [ref(contact)] : [],
			workflowStage:
				typeof options.workflowStage === 'string' && options.workflowStage
					? ref(options.workflowStage)
					: null,
			outcome: 'OPEN',
			targetValue: lead.targetValue ?? null,
			assignee: assignee ? ref(assignee) : null,
			leadSource: ref(lead.urn),
			invoices: [],
		});
		const current = await api.read<IDataObject>(Endpoint.LEAD, lead.urn);
		await api.update(Endpoint.LEAD, lead.urn, {
			...current,
			urn: lead.urn,
			status: 'QUALIFIED',
			outcome: 'CONVERTED',
			...(company && companyUrn ? { contactCompany: ref(companyUrn) } : {}),
		});
		return {
			deal,
			lead: await api.read<IDataObject>(Endpoint.LEAD, lead.urn),
			...(company ? { company } : {}),
		};
	}

	if (operation === 'setOutcome') {
		const target = urnParameter(this, i);
		const outcome = this.getNodeParameter('outcome', i) as string;
		const reason =
			outcome === 'LOST' ? String(this.getNodeParameter('lostReason', i, '')).trim() : '';
		const current = await api.read<IDataObject>(Endpoint.DEAL, target);
		await api.update(Endpoint.DEAL, target, {
			...current,
			urn: target,
			outcome,
			closeTimestamp: outcome === 'OPEN' ? null : nowTimestamp(),
			lostReason: reason || null,
		});
		return api.read<IDataObject>(Endpoint.DEAL, target);
	}

	throw new NodeOperationError(this.getNode(), `Unknown ${resource} operation "${operation}"`, {
		itemIndex: i,
	});
};
