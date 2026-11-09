import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import type { BaackApi } from '../shared/api';
import { toBaackTimestamp, toMoney } from '../shared/values';

/** Runs one operation for one input item: returns the records to output. */
export type OperationHandler = (
	this: IExecuteFunctions,
	api: BaackApi,
	operation: string,
	itemIndex: number,
) => Promise<IDataObject | IDataObject[]>;

export const DYNAMIC_OPTION_DESCRIPTION =
	'Choose from the list, or specify a URN using an <a href="https://docs.n8n.io/code/expressions/">expression</a>';

export const show = (resource: string, operation: string[]) => ({
	show: { resource: [resource], operation },
});

/** The company that owns new records, or whose records are listed. Empty means the API client's own company. */
export function ownerField(resource: string, operation: string[]): INodeProperties {
	return {
		displayName: 'Owner Company',
		name: 'owner',
		type: 'resourceLocator',
		default: { mode: 'list', value: '' },
		description:
			'The company that owns the records. Leave empty for the company the API client belongs to.',
		displayOptions: show(resource, operation),
		modes: [
			{
				displayName: 'From List',
				name: 'list',
				type: 'list',
				typeOptions: { searchListMethod: 'searchCompanies', searchable: true },
			},
			{
				displayName: 'By URN',
				name: 'id',
				type: 'string',
				placeholder: 'e.g. 0b7d6a52-…',
			},
		],
	};
}

/** A required URN parameter. */
export function urnField(
	resource: string,
	operation: string[],
	displayName: string,
	name = 'urn',
	description?: string,
): INodeProperties {
	return {
		displayName,
		name,
		type: 'string',
		required: true,
		default: '',
		displayOptions: show(resource, operation),
		...(description ? { description } : {}),
	};
}

export function returnAllAndLimit(resource: string, operation: string[]): INodeProperties[] {
	return [
		{
			displayName: 'Return All',
			name: 'returnAll',
			type: 'boolean',
			default: false,
			description: 'Whether to return all results or only up to a given limit',
			displayOptions: show(resource, operation),
		},
		{
			displayName: 'Limit',
			name: 'limit',
			type: 'number',
			typeOptions: { minValue: 1 },
			default: 50,
			description: 'Max number of results to return',
			displayOptions: { show: { resource: [resource], operation, returnAll: [false] } },
		},
	];
}

/** A dynamic dropdown of the owner's projects, identities or workflow stages, inside a collection. */
export function pickerField(
	displayName: string,
	name: string,
	loadOptionsMethod: 'getProjects' | 'getIdentities' | 'getWorkflowStages',
	extra: Partial<INodeProperties> = {},
): INodeProperties {
	return {
		displayName,
		name,
		type: 'options',
		typeOptions: { loadOptionsMethod, loadOptionsDependsOn: ['owner.value'] },
		default: '',
		description: DYNAMIC_OPTION_DESCRIPTION,
		...extra,
	};
}

export function urnsField(displayName: string, name: string, description: string): INodeProperties {
	return {
		displayName,
		name,
		type: 'string',
		default: '',
		description,
		placeholder: 'urn-1, urn-2',
	};
}

export const CURRENCY_FIELD: INodeProperties = {
	displayName: 'Currency',
	name: 'currencyCode',
	type: 'string',
	default: 'GBP',
	description: 'An ISO 4217 currency code, such as GBP, EUR or USD',
};

// ==========================================
// READING PARAMETERS
// ==========================================

/** The owner company's URN: the parameter, else the API client's company. */
export async function ownerUrn(
	this: IExecuteFunctions,
	api: BaackApi,
	itemIndex: number,
): Promise<string> {
	const chosen = String(
		this.getNodeParameter('owner', itemIndex, '', { extractValue: true }) ?? '',
	).trim();
	if (chosen) return chosen;
	const company = await api.defaultCompany();
	if (!company) {
		throw new NodeOperationError(
			this.getNode(),
			'No owner company: choose one, or use an API client that belongs to a company',
			{ itemIndex },
		);
	}
	return company;
}

/** How many records to return: undefined for all. */
export function limitOf(this: IExecuteFunctions, itemIndex: number): number | undefined {
	return this.getNodeParameter('returnAll', itemIndex, false)
		? undefined
		: (this.getNodeParameter('limit', itemIndex, 50) as number);
}

/** A date parameter as a Baack timestamp, read in the workflow's time zone when it has none. */
export function timestamp(
	this: IExecuteFunctions,
	value: unknown,
	itemIndex: number,
	field: string,
): string {
	try {
		return toBaackTimestamp(value, this.getTimezone());
	} catch (error) {
		throw new NodeOperationError(this.getNode(), `${field}: ${(error as Error).message}`, {
			itemIndex,
		});
	}
}

/** An amount in major units as Money, checking the currency. */
export function money(
	this: IExecuteFunctions,
	amount: number,
	currencyCode: unknown,
	itemIndex: number,
) {
	try {
		return toMoney(amount, String(currencyCode ?? 'GBP'));
	} catch (error) {
		throw new NodeOperationError(this.getNode(), (error as Error).message, { itemIndex });
	}
}

/** Fields of a collection that were given a value: unset strings and empty lists are left out. */
export function given(fields: IDataObject): IDataObject {
	return Object.fromEntries(
		Object.entries(fields).filter(
			([, value]) =>
				value !== undefined &&
				value !== null &&
				value !== '' &&
				!(Array.isArray(value) && value.length === 0),
		),
	);
}
