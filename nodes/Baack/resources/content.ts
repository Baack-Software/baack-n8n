import type { Entity } from '@baack-software/baack-ts-client';
import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeOperationError, jsonParse } from 'n8n-workflow';

import type { BaackApi } from '../shared/api';
import { Endpoint } from '../shared/endpoints';
import { ref, urnOf } from '../shared/values';
import {
	limitOf,
	money,
	ownerField,
	ownerUrn,
	returnAllAndLimit,
	show,
	timestamp,
	urnField,
	type OperationHandler,
} from './common';
import { removed, urnParameter } from './records';

const R = 'entity';

/** Each item type: its endpoint and where an entity lists it. */
export const ITEM_TYPES = {
	boolean: { endpoint: Endpoint.BOOLEAN, list: 'booleans' },
	dateTime: { endpoint: Endpoint.DATE_TIME, list: 'dateTimes' },
	double: { endpoint: Endpoint.DOUBLE, list: 'doubles' },
	image: { endpoint: Endpoint.IMAGE, list: 'images' },
	json: { endpoint: Endpoint.JSON, list: 'jsons' },
	latLong: { endpoint: Endpoint.LAT_LONG, list: 'latLongs' },
	link: { endpoint: Endpoint.LINK, list: 'links' },
	long: { endpoint: Endpoint.LONG, list: 'longs' },
	markdown: { endpoint: Endpoint.MARKDOWN, list: 'markdowns' },
	money: { endpoint: Endpoint.MONEY, list: 'money' },
	reference: { endpoint: Endpoint.REFERENCE, list: 'references' },
	template: { endpoint: Endpoint.TEMPLATE, list: 'templates' },
	text: { endpoint: Endpoint.TEXT, list: 'texts' },
} as const;
export type ItemType = keyof typeof ITEM_TYPES;

const valueFor = (types: ItemType[]) => ({
	show: { resource: [R], operation: ['setItem'], itemType: types },
});

export const contentProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [R] } },
		options: [
			{
				name: 'Create',
				value: 'create',
				description: 'Create an unpublished content entity, such as a page',
				action: 'Create an entity',
			},
			{
				name: 'Delete',
				value: 'delete',
				description: 'Delete an entity',
				action: 'Delete an entity',
			},
			{
				name: 'Get',
				value: 'get',
				description: 'Read an entity’s content by path or URN, language and variant',
				action: 'Get an entity',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				description: "List a company's entities",
				action: 'Get many entities',
			},
			{
				name: 'Publish',
				value: 'publish',
				description: 'Publish every item’s latest draft',
				action: 'Publish an entity',
			},
			{
				name: 'Set Item',
				value: 'setItem',
				description: 'Create or change one content item, found by type, name and sort order',
				action: 'Set an item on an entity',
			},
		],
		default: 'get',
	},
	ownerField(R, ['create', 'getAll']),
	urnField(R, ['delete', 'publish', 'setItem'], 'Entity URN'),

	// Get
	{
		displayName: 'Path or URN',
		name: 'locator',
		type: 'string',
		required: true,
		default: '',
		placeholder: '/home',
		description:
			'The entity’s path, such as /pricing, or its URN. Baack may answer with another language version: check the language and URN that come back.',
		displayOptions: show(R, ['get']),
	},
	{
		displayName: 'Path',
		name: 'path',
		type: 'string',
		required: true,
		default: '',
		placeholder: '/pricing',
		description: 'The entity’s name: the path the site reads it by',
		displayOptions: show(R, ['create']),
	},
	{
		displayName: 'Language',
		name: 'language',
		type: 'string',
		default: 'en-GB',
		description: 'A language tag: an ISO 639-1 code, optionally with a region, such as en or en-GB',
		displayOptions: show(R, ['get', 'create']),
	},
	{
		displayName: 'Variant',
		name: 'variant',
		type: 'string',
		default: '',
		description: 'Empty for the default variant',
		displayOptions: show(R, ['get', 'create']),
	},
	{
		displayName: 'Options',
		name: 'getOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show(R, ['get']),
		options: [
			{
				displayName: 'Simplify',
				name: 'simplify',
				type: 'boolean',
				default: true,
				description:
					'Whether to return the content as values by item name (each a list in sort order) instead of the raw entity',
			},
			{
				displayName: 'Version',
				name: 'version',
				type: 'options',
				options: [
					{
						name: 'Latest Draft',
						value: 'LATEST',
						description: 'Needs a signed-in session: an API token reads the published version',
					},
					{ name: 'Published', value: 'PUBLISHED' },
				],
				default: 'PUBLISHED',
			},
		],
	},

	// Get many
	...returnAllAndLimit(R, ['getAll']),

	// Set item
	{
		displayName: 'Item Type',
		name: 'itemType',
		type: 'options',
		options: [
			{ name: 'Boolean', value: 'boolean' },
			{ name: 'Date Time', value: 'dateTime' },
			{ name: 'Decimal Number', value: 'double' },
			{ name: 'JSON', value: 'json' },
			{ name: 'Lat Long', value: 'latLong' },
			{ name: 'Link', value: 'link' },
			{ name: 'Markdown', value: 'markdown' },
			{ name: 'Money', value: 'money' },
			{ name: 'Reference', value: 'reference', description: 'A link to another entity' },
			{ name: 'Template', value: 'template' },
			{ name: 'Text', value: 'text' },
			{ name: 'Whole Number', value: 'long' },
		],
		default: 'text',
		displayOptions: show(R, ['setItem']),
	},
	{
		displayName: 'Item Name',
		name: 'itemName',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'title',
		displayOptions: show(R, ['setItem']),
	},
	{
		displayName: 'Sort Order',
		name: 'sortOrder',
		type: 'number',
		typeOptions: { minValue: 0 },
		default: 0,
		description: 'The item’s place in a list of items with the same name; 0 for a single item',
		displayOptions: show(R, ['setItem']),
	},
	{
		displayName: 'Value',
		name: 'textValue',
		type: 'string',
		typeOptions: { rows: 4 },
		default: '',
		displayOptions: valueFor(['text', 'markdown', 'template']),
	},
	{
		displayName: 'Value',
		name: 'booleanValue',
		type: 'boolean',
		default: false,
		description: 'Whether the item is true',
		displayOptions: valueFor(['boolean']),
	},
	{
		displayName: 'Value',
		name: 'numberValue',
		type: 'number',
		default: 0,
		displayOptions: valueFor(['long', 'double']),
	},
	{
		displayName: 'Value',
		name: 'dateValue',
		type: 'dateTime',
		default: '',
		displayOptions: valueFor(['dateTime']),
	},
	{
		displayName: 'Value',
		name: 'jsonValue',
		type: 'json',
		default: '{}',
		displayOptions: valueFor(['json']),
	},
	{
		displayName: 'Amount',
		name: 'amount',
		type: 'number',
		typeOptions: { numberPrecision: 2 },
		default: 0,
		description: 'In the currency’s major units (pounds, not pence)',
		displayOptions: valueFor(['money']),
	},
	{
		displayName: 'Currency',
		name: 'currencyCode',
		type: 'string',
		default: 'GBP',
		displayOptions: valueFor(['money']),
	},
	{
		displayName: 'URL',
		name: 'href',
		type: 'string',
		default: '',
		placeholder: 'https://',
		displayOptions: valueFor(['link']),
	},
	{
		displayName: 'Link Text',
		name: 'linkText',
		type: 'string',
		default: '',
		displayOptions: valueFor(['link']),
	},
	{
		displayName: 'Rel',
		name: 'rel',
		type: 'string',
		default: '',
		displayOptions: valueFor(['link']),
	},
	{
		displayName: 'Latitude',
		name: 'latitude',
		type: 'number',
		default: 0,
		displayOptions: valueFor(['latLong']),
	},
	{
		displayName: 'Longitude',
		name: 'longitude',
		type: 'number',
		default: 0,
		displayOptions: valueFor(['latLong']),
	},
	{
		displayName: 'Referenced Entity URN',
		name: 'referenceUrn',
		type: 'string',
		default: '',
		description: 'Create the referenced entity first',
		displayOptions: valueFor(['reference']),
	},
	{
		displayName:
			'On a published entity a new item is live at once, while a changed item is saved as a draft until the entity is published',
		name: 'setItemNotice',
		type: 'notice',
		default: '',
		displayOptions: show(R, ['setItem']),
	},
];

// ==========================================
// EXECUTION
// ==========================================

interface Item {
	urn?: string;
	name: string;
	sortOrder: number;
	[field: string]: unknown;
}

/** What an item holds, by type, without its bookkeeping. */
function itemValue(type: ItemType, item: Item): unknown {
	switch (type) {
		case 'image':
			return {
				src: item.src ?? null,
				largeSrc: item.largeSrc ?? null,
				mediumSrc: item.mediumSrc ?? null,
				altText: item.altText ?? null,
			};
		case 'link':
			return { href: item.href, text: item.text ?? '', rel: item.rel ?? '', lang: item.lang ?? '' };
		case 'money':
			return {
				currencyCode: item.currencyCode,
				unitValue: item.unitValue,
				formattedValue: item.formattedValue ?? null,
			};
		case 'latLong':
			return { latitude: item.latitude, longitude: item.longitude };
		case 'reference':
			return urnOf(item.entityReference) ?? null;
		default:
			return item.value;
	}
}

/**
 * An entity's content as values by item name, each a list in sort order, whatever its type: the "transpose by name"
 * the client's TODO describes. `content.title[0]` is the title.
 */
export function simplifyEntity(entity: Entity): IDataObject {
	const byName = new Map<string, { sortOrder: number; value: unknown }[]>();
	for (const [type, { list }] of Object.entries(ITEM_TYPES) as [
		ItemType,
		(typeof ITEM_TYPES)[ItemType],
	][]) {
		for (const item of (entity as unknown as Record<string, Item[] | undefined>)[list] ?? []) {
			const entries = byName.get(item.name) ?? [];
			entries.push({ sortOrder: item.sortOrder ?? 0, value: itemValue(type, item) });
			byName.set(item.name, entries);
		}
	}
	const content: IDataObject = {};
	for (const [name, entries] of byName) {
		content[name] = entries
			.sort((a, b) => a.sortOrder - b.sortOrder)
			.map((entry) => entry.value) as IDataObject[];
	}
	const at = entity.name?.indexOf('/content/') ?? -1;
	return {
		urn: entity.urn,
		name: entity.name,
		...(at >= 0 ? { path: entity.name.slice(at + '/content'.length) } : {}),
		language: entity.language,
		variant: entity.variant ?? '',
		status: entity.status,
		publishTimestamp: entity.publishTimestamp ?? null,
		updatedTimestamp: entity.updatedTimestamp ?? null,
		alternativeLanguages: (entity.alternativeLanguages ?? []).map((other) => ({
			urn: other.urn,
			language: other.language,
		})),
		content,
	};
}

/** The fields to send for a Set Item, by type. */
function itemFields(this: IExecuteFunctions, type: ItemType, i: number): IDataObject {
	switch (type) {
		case 'text':
		case 'markdown':
		case 'template':
			return { value: this.getNodeParameter('textValue', i, '') as string };
		case 'boolean':
			return { value: this.getNodeParameter('booleanValue', i, false) as boolean };
		case 'long':
			return { value: Math.trunc(this.getNodeParameter('numberValue', i, 0) as number) };
		case 'double':
			return { value: this.getNodeParameter('numberValue', i, 0) as number };
		case 'dateTime':
			return { value: timestamp.call(this, this.getNodeParameter('dateValue', i), i, 'Value') };
		case 'json': {
			const raw = this.getNodeParameter('jsonValue', i, '{}');
			return {
				value:
					typeof raw === 'string'
						? jsonParse(raw, { errorMessage: 'The value isn’t valid JSON' })
						: raw,
			};
		}
		case 'money':
			return {
				...money.call(
					this,
					this.getNodeParameter('amount', i, 0) as number,
					this.getNodeParameter('currencyCode', i, 'GBP'),
					i,
				),
			};
		case 'link': {
			const fields: IDataObject = { href: String(this.getNodeParameter('href', i, '')).trim() };
			const text = String(this.getNodeParameter('linkText', i, ''));
			const rel = String(this.getNodeParameter('rel', i, ''));
			if (text) fields.text = text;
			if (rel) fields.rel = rel;
			return fields;
		}
		case 'latLong':
			return {
				latitude: this.getNodeParameter('latitude', i, 0) as number,
				longitude: this.getNodeParameter('longitude', i, 0) as number,
			};
		case 'reference':
			return { entityReference: ref(String(this.getNodeParameter('referenceUrn', i, ''))) };
		default:
			throw new NodeOperationError(this.getNode(), `Items of type ${type} can't be set here`, {
				itemIndex: i,
			});
	}
}

/** Whether an existing item already holds `fields`. */
function holds(item: Item, fields: IDataObject): boolean {
	return Object.entries(fields).every(([field, value]) => {
		const current =
			field === 'entityReference' ? { urn: urnOf(item.entityReference) } : item[field];
		return JSON.stringify(current ?? '') === JSON.stringify(value ?? '');
	});
}

/** The entity's items as far as the token can see them: the latest drafts when it may read them, else the live ones. */
async function currentItems(api: BaackApi, urn: string): Promise<Entity> {
	const entity = await api.read<Entity>(Endpoint.ENTITY, urn);
	const view = await api.read<Entity>(Endpoint.ENTITY_VIEW, urn, {
		language: entity.language,
		variant: entity.variant ?? '',
		version: 'LATEST',
	});
	// The view may answer with another language version; only this entity's own items count.
	return view?.urn === urn ? view : entity;
}

async function setItem(this: IExecuteFunctions, api: BaackApi, i: number): Promise<IDataObject> {
	const entityUrn = urnParameter(this, i);
	const type = this.getNodeParameter('itemType', i) as ItemType;
	const name = String(this.getNodeParameter('itemName', i)).trim();
	const sortOrder = this.getNodeParameter('sortOrder', i, 0) as number;
	if (!name) throw new NodeOperationError(this.getNode(), 'An item needs a name', { itemIndex: i });
	const fields = itemFields.call(this, type, i);
	const { endpoint, list } = ITEM_TYPES[type];

	const entity = await currentItems(api, entityUrn);
	const existing = ((entity as unknown as Record<string, Item[] | undefined>)[list] ?? []).find(
		(item) => item.name === name && (item.sortOrder ?? 0) === sortOrder,
	);
	const body = { ...fields, name, sortOrder, entity: ref(entityUrn) };
	if (existing?.urn) {
		if (holds(existing, fields))
			return { entity: entityUrn, action: 'unchanged', item: existing as IDataObject };
		const saved = await api.update<IDataObject>(endpoint, existing.urn, {
			...body,
			urn: existing.urn,
		});
		return { entity: entityUrn, action: 'updated', item: saved };
	}
	return {
		entity: entityUrn,
		action: 'created',
		item: await api.create<IDataObject>(endpoint, body),
	};
}

export const executeContent: OperationHandler = async function (this, api, operation, i) {
	if (operation === 'get') {
		const options = this.getNodeParameter('getOptions', i, {}) as IDataObject;
		const qs: IDataObject = {
			language: String(this.getNodeParameter('language', i, 'en-GB')).trim(),
			variant: String(this.getNodeParameter('variant', i, '')).trim(),
		};
		if (options.version === 'LATEST') qs.version = 'LATEST';
		const entity = await api.read<Entity>(
			Endpoint.ENTITY_VIEW,
			String(this.getNodeParameter('locator', i)).trim(),
			qs,
		);
		return options.simplify === false ? (entity as unknown as IDataObject) : simplifyEntity(entity);
	}

	if (operation === 'create') {
		const path = String(this.getNodeParameter('path', i)).trim();
		if (!path.startsWith('/')) {
			throw new NodeOperationError(
				this.getNode(),
				'An entity’s path starts with a slash, such as /pricing',
				{ itemIndex: i },
			);
		}
		return api.create<IDataObject>(Endpoint.ENTITY, {
			owner: ref(await ownerUrn.call(this, api, i)),
			status: 'DRAFT_UNPUBLISHED',
			name: path,
			language: String(this.getNodeParameter('language', i, 'en-GB')).trim(),
			variant: String(this.getNodeParameter('variant', i, '')).trim(),
		});
	}

	if (operation === 'publish') {
		const urn = urnParameter(this, i);
		const entity = await api.read<Entity>(Endpoint.ENTITY, urn);
		const owner = urnOf(entity.owner);
		if (!owner)
			throw new NodeOperationError(this.getNode(), `Entity ${urn} has no owner`, { itemIndex: i });
		await api.update(Endpoint.ENTITY, urn, {
			owner: { urn: owner },
			name: entity.name,
			language: entity.language,
			variant: entity.variant ?? '',
			status: 'PUBLISH',
		});
		// The status moves on from PUBLISH once the publish has been made.
		return api.read<IDataObject>(Endpoint.ENTITY, urn);
	}

	if (operation === 'delete') return removed(api, Endpoint.ENTITY, urnParameter(this, i));

	if (operation === 'getAll') {
		const items = await api.search(
			{ owner: await ownerUrn.call(this, api, i), scopes: ['ENTITY'], order: 'NAME' },
			{ max: limitOf.call(this, i) },
		);
		return items.filter((item) => item.type === 'ENTITY') as unknown as IDataObject[];
	}

	if (operation === 'setItem') return setItem.call(this, api, i);

	throw new NodeOperationError(this.getNode(), `Unknown entity operation "${operation}"`, {
		itemIndex: i,
	});
};
