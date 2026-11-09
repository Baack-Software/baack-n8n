import type {
	ApiError,
	ClientContext,
	IncludeScope,
	Search,
	SearchContext,
	SearchItem,
	SearchOrder,
} from '@baack-software/baack-ts-client';
import type {
	IDataObject,
	IHttpRequestMethods,
	IHttpRequestOptions,
	IN8nHttpFullResponse,
	INode,
	JsonObject,
} from 'n8n-workflow';
import { jsonParse, NodeApiError, NodeOperationError, sleep } from 'n8n-workflow';

import { Endpoint, join } from './endpoints';

/** Sends one HTTP request with the credential's authentication, answering whatever the status. */
export type Send = (options: IHttpRequestOptions) => Promise<IN8nHttpFullResponse>;

export interface BaackApiOptions {
	/** Waits between retries and search polls. Default: n8n's `sleep`. */
	pause?: (ms: number) => Promise<void>;
	/** Most attempts per request, the first included. Default 4. */
	attempts?: number;
}

export interface SearchQuery {
	owner: string;
	scopes: IncludeScope[];
	context?: SearchContext;
	order?: SearchOrder;
}

export interface SearchOptions {
	/** Stop following pages once this many items are in. */
	max?: number;
	/** Give up after this long waiting for the full result. Default 60 s. */
	timeoutMs?: number;
}

/** The API is rate limited (10 requests a second), so records found by search are read a few at a time. */
export const READS_AT_ONCE = 4;

const MAX_WAIT_MS = 60_000;

/** The HTTP status of a Baack API failure, or undefined for anything else. */
export function httpStatus(error: unknown): number | undefined {
	if (!(error instanceof NodeApiError) || !error.httpCode) return undefined;
	const status = Number(error.httpCode);
	return Number.isFinite(status) ? status : undefined;
}

/** The message of a refused request: Baack's code and detail, and a hint for the 404 that also means "not allowed". */
export function describeFailure(status: number, body: unknown): string {
	const error = body !== null && typeof body === 'object' ? (body as ApiError) : undefined;
	const parts = [error?.apiCode, error?.detail].filter(Boolean);
	return `Baack API error ${status}${parts.length ? `: ${parts.join(' ')}` : ''}`;
}

/**
 * The Baack API, as `@baack-software/baack-ts-client` and the tasks and CRM modules use it, on n8n's HTTP helpers:
 *
 * - Updates replace the stored representation, so callers read, merge and send it whole.
 * - Searches run asynchronously: created, then read again until `FULL_RESULT`, then followed page by page.
 * - Rate limits (429) are retried after `Retry-After`; reads are also retried after a server error, timeout or network
 *   failure. Other writes are never retried, since the API may have acted on them.
 *
 * Failures are thrown as n8n's `NodeApiError`, with Baack's code and detail and the HTTP status as `httpCode`.
 */
export class BaackApi {
	readonly baseUrl: string;
	private readonly pause: (ms: number) => Promise<void>;
	private readonly attempts: number;
	private context?: Promise<ClientContext>;

	constructor(
		private readonly send: Send,
		baseUrl: string,
		private readonly node: INode,
		options: BaackApiOptions = {},
	) {
		this.baseUrl = baseUrl.replace(/\/+$/, '');
		this.pause = options.pause ?? sleep;
		this.attempts = Math.max(1, options.attempts ?? 4);
	}

	/** Sends a request and answers its parsed body; throws `NodeApiError` on a failure. */
	async request<T>(
		method: IHttpRequestMethods,
		path: string,
		body?: unknown,
		qs?: IDataObject,
	): Promise<T> {
		return (await this.call<T>(method, path, body, qs, false)) as T;
	}

	read<T>(endpoint: string, urn: string, qs?: IDataObject): Promise<T> {
		return this.request<T>('GET', join(endpoint, urn), undefined, qs);
	}

	/** Reads a record, or answers undefined when there is none (404). */
	readIfExists<T>(endpoint: string, urn: string, qs?: IDataObject): Promise<T | undefined> {
		return this.call<T>('GET', join(endpoint, urn), undefined, qs, true);
	}

	create<T>(endpoint: string, body: unknown): Promise<T> {
		return this.request<T>('POST', endpoint, body);
	}

	update<T>(endpoint: string, urn: string, body: unknown): Promise<T> {
		return this.request<T>('PUT', join(endpoint, urn), body);
	}

	async delete(endpoint: string, urn: string): Promise<void> {
		await this.request('DELETE', join(endpoint, urn));
	}

	/** Deletes a record; one already gone (404) counts as deleted. */
	async deleteIfExists(endpoint: string, urn: string): Promise<void> {
		await this.call('DELETE', join(endpoint, urn), undefined, undefined, true);
	}

	/**
	 * Reads a representation, applies `changes` and sends it whole, since the API stores what an update sends and clears
	 * what it leaves out. Returns the representation as read back after the update.
	 */
	async merge<T extends object>(endpoint: string, urn: string, changes: IDataObject): Promise<T> {
		const current = await this.read<IDataObject>(endpoint, urn);
		await this.update(endpoint, urn, { ...current, ...changes, urn });
		return this.read<T>(endpoint, urn);
	}

	/** The session and API client the credential's token acts as. Read once per `BaackApi`. */
	clientContext(): Promise<ClientContext> {
		this.context ??= this.request<ClientContext>('GET', Endpoint.CLIENT_CONTEXT);
		this.context.then(undefined, () => {
			this.context = undefined;
		});
		return this.context;
	}

	/** The company of the credential's API client, which owns what it creates unless told otherwise. */
	async defaultCompany(): Promise<string | undefined> {
		return (await this.clientContext()).company?.urn || undefined;
	}

	/** Runs a search, waits for its full result, and returns its items across pages. */
	async search(query: SearchQuery, options: SearchOptions = {}): Promise<SearchItem[]> {
		const { max = Number.POSITIVE_INFINITY, timeoutMs = 60_000 } = options;
		// The API resolves the owner by URN.
		const body: IDataObject = { owner: { urn: query.owner }, includeScopes: query.scopes };
		if (query.context) body.context = query.context as IDataObject;
		if (query.order) body.order = query.order;

		let search = await this.create<Search>(Endpoint.SEARCH, body);
		const urn = search?.urn;
		if (!urn) throw new NodeOperationError(this.node, 'Baack started a search without a URN');
		let waited = 0;
		for (
			let wait = 250;
			search.status !== 'FULL_RESULT';
			wait = Math.min(Math.round(wait * 1.5), 2000)
		) {
			if (waited + wait > timeoutMs) {
				throw new NodeOperationError(
					this.node,
					`The Baack search ${urn} had no full result after ${Math.round(timeoutMs / 1000)} s`,
				);
			}
			await this.pause(wait);
			waited += wait;
			search = await this.read<Search>(Endpoint.SEARCH, urn);
		}

		const items = [...(search.items ?? [])];
		let pagination = search.pagination;
		while (items.length < max && pagination?.isMorePages && pagination.after) {
			const page = await this.read<Search>(Endpoint.SEARCH, urn, { after: pagination.after });
			items.push(...(page.items ?? []));
			pagination = page.pagination;
		}
		return items.slice(0, max);
	}

	/**
	 * Reads each URN, a few at a time, keeping the order. A record deleted since it was found (404) is left out. Stops
	 * once `max` records are kept when given; `keep` filters them as they are read.
	 */
	async readEach<T>(
		endpoint: string,
		urns: readonly string[],
		options: { max?: number; keep?: (record: T) => boolean } = {},
	): Promise<T[]> {
		const { max = Number.POSITIVE_INFINITY, keep = () => true } = options;
		const kept: T[] = [];
		for (let start = 0; start < urns.length && kept.length < max; start += READS_AT_ONCE) {
			const batch = await Promise.all(
				urns.slice(start, start + READS_AT_ONCE).map((urn) => this.readIfExists<T>(endpoint, urn)),
			);
			for (const record of batch) if (record !== undefined && keep(record)) kept.push(record);
		}
		return kept.slice(0, max);
	}

	/** Whether `url` is on this API's origin, so the credential's token may be sent to it. */
	isOwnUrl(url: string): boolean {
		try {
			return new URL(url, this.baseUrl).origin === new URL(this.baseUrl).origin;
		} catch {
			return false;
		}
	}

	private async call<T>(
		method: IHttpRequestMethods,
		path: string,
		body: unknown,
		qs: IDataObject | undefined,
		allowMissing: boolean,
	): Promise<T | undefined> {
		const options: IHttpRequestOptions = {
			method,
			url: this.baseUrl + path,
			headers: { Accept: 'application/json' },
			json: true,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
		};
		if (body !== undefined) options.body = body as IHttpRequestOptions['body'];
		if (qs) options.qs = qs;
		const read = method === 'GET';

		for (let attempt = 1; ; attempt++) {
			const backoff = Math.min(1000 * 2 ** (attempt - 1), MAX_WAIT_MS);
			let response: IN8nHttpFullResponse;
			try {
				response = await this.send(options);
			} catch (error) {
				// No answer at all: only a read is safe to send again.
				if (!read || attempt >= this.attempts) {
					throw new NodeApiError(this.node, error as JsonObject, {
						message: `Couldn't reach Baack: ${(error as Error).message}`,
						description: `${method} ${path}`,
					});
				}
				await this.pause(backoff);
				continue;
			}
			const status = response.statusCode;
			const parsed = parseBody(response.body);
			if (status >= 200 && status < 300) return parsed as T;
			if (status === 404 && allowMissing) return undefined;
			const retry = status === 429 || (read && (status >= 500 || status === 408));
			if (!retry || attempt >= this.attempts) throw this.failure(status, method, path, parsed);
			await this.pause(Math.min(Math.max(backoff, retryAfter(response.headers) ?? 0), MAX_WAIT_MS));
		}
	}

	private failure(status: number, method: string, path: string, body: unknown): NodeApiError {
		const error = body !== null && typeof body === 'object' ? (body as ApiError) : undefined;
		const fields =
			error?.fields?.map((field) => `${field.name}${field.detail ? `: ${field.detail}` : ''}`) ??
			[];
		const description = [
			status === 404
				? 'Baack also answers 404 when the API client lacks the permission it needs.'
				: '',
			fields.length ? `Fields: ${fields.join('; ')}` : '',
			`${method} ${path}`,
		]
			.filter(Boolean)
			.join('\n');
		return new NodeApiError(this.node, (error ?? { body: String(body ?? '') }) as JsonObject, {
			message: describeFailure(status, body),
			description,
			httpCode: String(status),
		});
	}
}

function parseBody(body: unknown): unknown {
	if (body === undefined || body === null || body === '') return undefined;
	if (typeof body !== 'string') return body;
	return jsonParse<unknown>(body, { fallbackValue: body });
}

/** A `Retry-After` header, in seconds or as an HTTP date, as milliseconds from now. */
export function retryAfter(headers: IDataObject | undefined): number | undefined {
	const raw = headers?.['retry-after'] ?? headers?.['Retry-After'];
	const value = Array.isArray(raw) ? raw[0] : raw;
	if (typeof value !== 'string' && typeof value !== 'number') return undefined;
	const seconds = Number(value);
	if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1000 : undefined;
	const date = Date.parse(String(value));
	return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}
