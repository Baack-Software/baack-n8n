import type { Identity } from '@baack-software/baack-ts-client';
import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import type { BaackApi } from '../shared/api';
import { Endpoint } from '../shared/endpoints';
import { ref, urnOf } from '../shared/values';
import {
	limitOf,
	ownerField,
	ownerUrn,
	returnAllAndLimit,
	show,
	urnField,
	type OperationHandler,
} from './common';
import { listOwned, removed, urnParameter } from './records';

const CONTACT = 'contact';
const COMPANY = 'company';

const SIMPLIFY: INodeProperties = {
	displayName: 'Simplify',
	name: 'simplify',
	type: 'boolean',
	default: true,
	description:
		'Whether to return the name, email and telephone only, instead of the whole identity',
};

export const peopleProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [CONTACT] } },
		options: [
			{
				name: 'Create',
				value: 'create',
				description: 'Create a person: an identity with a name, email and telephone',
				action: 'Create a contact',
			},
			{
				name: 'Delete',
				value: 'delete',
				description: 'Delete a contact’s identity, and what was made with it',
				action: 'Delete a contact',
			},
			{ name: 'Get', value: 'get', description: 'Get a contact', action: 'Get a contact' },
			{
				name: 'Get Many',
				value: 'getAll',
				description: "List a company's contacts",
				action: 'Get many contacts',
			},
			{
				name: 'Update',
				value: 'update',
				description: 'Change a contact’s name, email or telephone',
				action: 'Update a contact',
			},
		],
		default: 'create',
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [COMPANY] } },
		options: [
			{
				name: 'Create',
				value: 'create',
				description: 'Create a company, such as a customer, owned by your company',
				action: 'Create a company',
			},
			{ name: 'Get', value: 'get', description: 'Get a company', action: 'Get a company' },
			{
				name: 'Get Many',
				value: 'getAll',
				description: 'List the companies a company owns',
				action: 'Get many companies',
			},
			{
				name: 'Update',
				value: 'update',
				description: 'Rename a company',
				action: 'Update a company',
			},
		],
		default: 'create',
	},

	ownerField(CONTACT, ['create', 'getAll']),
	ownerField(COMPANY, ['create', 'getAll']),
	urnField(CONTACT, ['get', 'delete', 'update'], 'Identity URN'),
	urnField(COMPANY, ['get', 'update'], 'Company URN'),

	// Contact
	{
		displayName: 'Given Name',
		name: 'givenName',
		type: 'string',
		required: true,
		default: '',
		displayOptions: show(CONTACT, ['create']),
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show(CONTACT, ['create']),
		options: [
			{
				displayName: 'Company URN',
				name: 'company',
				type: 'string',
				default: '',
				description: 'The customer company the person belongs to',
			},
			{
				displayName: 'Email',
				name: 'email',
				type: 'string',
				placeholder: 'name@email.com',
				default: '',
			},
			{ displayName: 'Family Name', name: 'familyName', type: 'string', default: '' },
			{ displayName: 'Telephone', name: 'telephone', type: 'string', default: '' },
		],
	},
	{
		displayName: 'Update Fields',
		name: 'updateFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		description: 'An emptied email or telephone is deleted',
		displayOptions: show(CONTACT, ['update']),
		options: [
			{
				displayName: 'Email',
				name: 'email',
				type: 'string',
				placeholder: 'name@email.com',
				default: '',
			},
			{ displayName: 'Family Name', name: 'familyName', type: 'string', default: '' },
			{ displayName: 'Given Name', name: 'givenName', type: 'string', default: '' },
			{ displayName: 'Telephone', name: 'telephone', type: 'string', default: '' },
		],
	},
	{ ...SIMPLIFY, displayOptions: show(CONTACT, ['get', 'getAll', 'update']) },
	...returnAllAndLimit(CONTACT, ['getAll']),

	// Company
	{
		displayName: 'Name',
		name: 'name',
		type: 'string',
		required: true,
		default: '',
		displayOptions: show(COMPANY, ['create', 'update']),
	},
	...returnAllAndLimit(COMPANY, ['getAll']),
];

// ==========================================
// EXECUTION
// ==========================================

/**
 * A contact's identity label: their initials, such as "J.S.". A label isn't held securely, so it never carries the
 * person's name, which goes in the person's name record instead (as the CRM module does).
 */
export function initials(givenName: string, familyName?: string): string {
	return [givenName, familyName ?? '']
		.map((name) => name.trim().charAt(0).toUpperCase())
		.filter(Boolean)
		.map((initial) => `${initial}.`)
		.join('');
}

/** A contact as most workflows want it: who, how to reach them, and their companies. */
export function simplifyIdentity(identity: Identity): IDataObject {
	const name = identity.persons?.[0]?.names?.[0];
	const givenName = name?.givenName ?? '';
	const familyName = name?.familyName ?? '';
	return {
		urn: identity.urn,
		name: [givenName, familyName].filter(Boolean).join(' ') || identity.label || '',
		givenName,
		familyName,
		email: identity.emails?.[0]?.email ?? '',
		telephone: identity.telephones?.[0]?.number ?? '',
		companies: (identity.companies ?? []).flatMap((company) =>
			urnOf(company) ? [company.urn] : [],
		),
		owner: urnOf(identity.owner) ?? '',
	};
}

/**
 * Sets an identity's first email or telephone: changed when it differs, made when there's none, deleted when emptied,
 * and left alone when not given.
 */
async function setFirst(
	api: BaackApi,
	endpoint: string,
	existing: { urn: string; email?: string; number?: string } | undefined,
	field: 'email' | 'number',
	value: unknown,
	identity: string,
): Promise<void> {
	if (typeof value !== 'string') return;
	const next = value.trim();
	if (existing?.[field] === next) return;
	if (existing && !next) return api.delete(endpoint, existing.urn);
	if (existing) {
		await api.merge(endpoint, existing.urn, { [field]: next });
		return;
	}
	if (next) await api.create(endpoint, { identity: ref(identity), [field]: next });
}

async function createContact(this: IExecuteFunctions, api: BaackApi, i: number): Promise<Identity> {
	const fields = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
	const givenName = String(this.getNodeParameter('givenName', i)).trim();
	if (!givenName)
		throw new NodeOperationError(this.getNode(), 'A contact needs a given name', { itemIndex: i });
	const familyName = typeof fields.familyName === 'string' ? fields.familyName.trim() : '';
	const company = typeof fields.company === 'string' ? fields.company.trim() : '';

	const identity = await api.create<{ urn: string }>(Endpoint.IDENTITY, {
		owner: ref(await ownerUrn.call(this, api, i)),
		label: initials(givenName, familyName),
		companies: company ? [ref(company)] : [],
	});
	let made = false;
	try {
		const person = await api.create<{ urn: string }>(Endpoint.PERSON, {
			identity: ref(identity.urn),
		});
		await api.create(Endpoint.PERSON_NAME, {
			person: ref(person.urn),
			givenName,
			familyName: familyName || null,
		});
		const email = typeof fields.email === 'string' ? fields.email.trim() : '';
		if (email) await api.create(Endpoint.EMAIL, { identity: ref(identity.urn), email });
		const number = typeof fields.telephone === 'string' ? fields.telephone.trim() : '';
		if (number) await api.create(Endpoint.TELEPHONE, { identity: ref(identity.urn), number });
		made = true;
	} finally {
		// If any part was refused (an email the API doesn't accept, say), deleting the identity takes what was made
		// with it, so a retry doesn't leave a half-made contact behind. The refusal is what's reported.
		if (!made) await api.deleteIfExists(Endpoint.IDENTITY, identity.urn).catch(() => undefined);
	}
	return api.read<Identity>(Endpoint.IDENTITY, identity.urn);
}

async function updateContact(this: IExecuteFunctions, api: BaackApi, i: number): Promise<Identity> {
	const target = urnParameter(this, i);
	const fields = this.getNodeParameter('updateFields', i, {}) as IDataObject;
	const identity = await api.read<Identity>(Endpoint.IDENTITY, target);

	if (typeof fields.givenName === 'string' || typeof fields.familyName === 'string') {
		const person = identity.persons?.[0];
		const name = person?.names?.[0];
		const givenName =
			typeof fields.givenName === 'string' ? fields.givenName.trim() : (name?.givenName ?? '');
		const familyName =
			typeof fields.familyName === 'string' ? fields.familyName.trim() : (name?.familyName ?? '');
		if (!givenName)
			throw new NodeOperationError(this.getNode(), 'A contact needs a given name', {
				itemIndex: i,
			});
		if (name?.urn) {
			await api.merge(Endpoint.PERSON_NAME, name.urn, {
				givenName,
				familyName: familyName || null,
			});
		} else {
			const personUrn =
				person?.urn ??
				(await api.create<{ urn: string }>(Endpoint.PERSON, { identity: ref(target) })).urn;
			await api.create(Endpoint.PERSON_NAME, {
				person: ref(personUrn),
				givenName,
				familyName: familyName || null,
			});
		}
		await api.update(Endpoint.IDENTITY, target, {
			...identity,
			urn: target,
			label: initials(givenName, familyName),
		});
	}
	await setFirst(api, Endpoint.EMAIL, identity.emails?.[0], 'email', fields.email, target);
	await setFirst(
		api,
		Endpoint.TELEPHONE,
		identity.telephones?.[0],
		'number',
		fields.telephone,
		target,
	);
	return api.read<Identity>(Endpoint.IDENTITY, target);
}

export const executePeople: OperationHandler = async function (this, api, operation, i) {
	const resource = this.getNodeParameter('resource', i) as string;

	if (resource === COMPANY) {
		if (operation === 'get') return api.read<IDataObject>(Endpoint.COMPANY, urnParameter(this, i));
		if (operation === 'getAll') {
			return listOwned(
				api,
				Endpoint.COMPANY,
				'COMPANY',
				await ownerUrn.call(this, api, i),
				limitOf.call(this, i),
			);
		}
		if (operation === 'create') {
			return api.create<IDataObject>(Endpoint.COMPANY, {
				owner: ref(await ownerUrn.call(this, api, i)),
				name: String(this.getNodeParameter('name', i)).trim(),
			});
		}
		if (operation === 'update') {
			return api.merge<IDataObject>(Endpoint.COMPANY, urnParameter(this, i), {
				name: String(this.getNodeParameter('name', i)).trim(),
			});
		}
		throw new NodeOperationError(this.getNode(), `Unknown company operation "${operation}"`, {
			itemIndex: i,
		});
	}

	const simplify = (identity: Identity) =>
		this.getNodeParameter('simplify', i, true)
			? simplifyIdentity(identity)
			: (identity as unknown as IDataObject);
	if (operation === 'get')
		return simplify(await api.read<Identity>(Endpoint.IDENTITY, urnParameter(this, i)));
	if (operation === 'delete') return removed(api, Endpoint.IDENTITY, urnParameter(this, i));
	if (operation === 'create') return simplifyIdentity(await createContact.call(this, api, i));
	if (operation === 'update') return simplify(await updateContact.call(this, api, i));
	if (operation === 'getAll') {
		const identities = await listOwned(
			api,
			Endpoint.IDENTITY,
			'IDENTITY',
			await ownerUrn.call(this, api, i),
			limitOf.call(this, i),
		);
		return identities.map((identity) => simplify(identity as unknown as Identity));
	}
	throw new NodeOperationError(this.getNode(), `Unknown contact operation "${operation}"`, {
		itemIndex: i,
	});
};
