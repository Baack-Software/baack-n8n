import type { Company, CompanyPage, Identity, Workflow } from '@baack-software/baack-ts-client';
import type {
	ILoadOptionsFunctions,
	INodeListSearchResult,
	INodePropertyOptions,
} from 'n8n-workflow';

import { simplifyIdentity } from './resources/people';
import type { BaackApi } from './shared/api';
import { baackApi, nodeError } from './shared/context';
import { Endpoint } from './shared/endpoints';

/** Most identities read one by one for their names; beyond that the search's labels (often initials) are shown. */
const MAX_NAMED_IDENTITIES = 32;

const matches = (filter: string | undefined) => {
	const wanted = filter?.trim().toLowerCase();
	return (text: string) => !wanted || text.toLowerCase().includes(wanted);
};

/** The owner chosen on the node, or the API client's company. */
async function owner(this: ILoadOptionsFunctions, api: BaackApi): Promise<string> {
	let chosen: unknown;
	try {
		chosen = this.getCurrentNodeParameter('owner', { extractValue: true });
	} catch {
		chosen = undefined;
	}
	const urn = typeof chosen === 'string' ? chosen.trim() : '';
	if (urn) return urn;
	const company = await api.defaultCompany();
	if (!company) throw new Error('Choose an owner company: the API client belongs to none');
	return company;
}

async function guarded<T>(
	context: ILoadOptionsFunctions,
	load: (api: BaackApi) => Promise<T>,
): Promise<T> {
	try {
		return await load(await baackApi.call(context));
	} catch (error) {
		throw nodeError(context, error);
	}
}

export const listSearch = {
	/** The companies the API client can manage, page by page. */
	async searchCompanies(
		this: ILoadOptionsFunctions,
		filter?: string,
		paginationToken?: string,
	): Promise<INodeListSearchResult> {
		return guarded(this, async (api) => {
			const path =
				paginationToken && api.isOwnUrl(paginationToken)
					? new URL(paginationToken, api.baseUrl)
					: undefined;
			const page = path
				? await api.request<CompanyPage>('GET', path.pathname + path.search)
				: await api.request<CompanyPage>('GET', Endpoint.COMPANIES);
			const keep = matches(filter);
			const results = (page?.companies ?? [])
				.map((company: Company) => ({ name: company.name || company.urn, value: company.urn }))
				.filter((option) => keep(option.name));
			const next = page?.nextPageUrl;
			return { results, ...(next && api.isOwnUrl(next) ? { paginationToken: next } : {}) };
		});
	},
};

export const loadOptions = {
	async getProjects(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		return guarded(this, async (api) => {
			const items = await api.search({
				owner: await owner.call(this, api),
				scopes: ['PROJECT'],
				order: 'NAME',
			});
			return items
				.filter((item) => item.type === 'PROJECT')
				.map((item) => ({ name: item.name || item.urn, value: item.urn }));
		});
	},

	async getIdentities(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		return guarded(this, async (api) => {
			const items = (
				await api.search({ owner: await owner.call(this, api), scopes: ['IDENTITY'] })
			).filter((item) => item.type === 'IDENTITY');
			// A search names an identity by its label, which may only be initials: read a few for their person's name.
			const named =
				items.length <= MAX_NAMED_IDENTITIES
					? await api.readEach<Identity>(
							Endpoint.IDENTITY,
							items.map((item) => item.urn),
						)
					: [];
			const names = new Map(named.map((identity) => [identity.urn, simplifyIdentity(identity)]));
			return items
				.map((item) => {
					const person = names.get(item.urn);
					const label = (person?.name as string) || item.name || item.urn;
					return { name: person?.email ? `${label} (${person.email})` : label, value: item.urn };
				})
				.sort((a, b) => a.name.localeCompare(b.name));
		});
	},

	/** Every stage of the owner's workflows (task workflows and sales pipelines), as "Workflow › Stage". */
	async getWorkflowStages(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		return guarded(this, async (api) => {
			const items = await api.search({
				owner: await owner.call(this, api),
				scopes: ['WORKFLOW'],
				order: 'NAME',
			});
			const workflows = await api.readEach<Workflow>(
				Endpoint.WORKFLOW,
				items.filter((item) => item.type === 'WORKFLOW').map((item) => item.urn),
			);
			return workflows.flatMap((workflow) =>
				[...(workflow.stages ?? [])]
					.sort((a, b) => a.order - b.order)
					.map((stage) => ({ name: `${workflow.name} › ${stage.name}`, value: stage.urn })),
			);
		});
	},
};
