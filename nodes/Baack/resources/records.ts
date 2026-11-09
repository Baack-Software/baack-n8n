import type { IncludeScope } from '@baack-software/baack-ts-client';
import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';

import type { BaackApi } from '../shared/api';

/** The required `urn` parameter, trimmed. */
export function urnParameter(context: IExecuteFunctions, itemIndex: number, name = 'urn'): string {
	return String(context.getNodeParameter(name, itemIndex)).trim();
}

/**
 * Every record a company owns in one search scope, read in full: found by search, then read a few at a time, as the
 * CRM module lists them. Stops after `limit` when given.
 */
export async function listOwned(
	api: BaackApi,
	endpoint: string,
	scope: IncludeScope,
	owner: string,
	limit?: number,
	keep?: (record: IDataObject) => boolean,
): Promise<IDataObject[]> {
	const items = await api.search({ owner, scopes: [scope] }, { max: keep ? undefined : limit });
	const urns = items.filter((item) => item.type === scope).map((item) => item.urn);
	return api.readEach<IDataObject>(endpoint, urns, { max: limit, keep });
}

/** Deletes a record and says so, as n8n nodes output a delete. */
export async function removed(api: BaackApi, endpoint: string, urn: string): Promise<IDataObject> {
	await api.delete(endpoint, urn);
	return { urn, deleted: true };
}
