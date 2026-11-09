import type {
	IExecuteFunctions,
	IHookFunctions,
	ILoadOptionsFunctions,
	IN8nHttpFullResponse,
	IWebhookFunctions,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

import { BaackApi, type BaackApiOptions } from './api';

export const DEFAULT_BASE_URL = 'https://api.baack.co';

type Context = IExecuteFunctions | ILoadOptionsFunctions | IHookFunctions | IWebhookFunctions;

/** The Baack API with this node's `baackApi` credential, through n8n's HTTP helpers (proxies, logging, and so on). */
export async function baackApi(this: Context, apiOptions?: BaackApiOptions): Promise<BaackApi> {
	const credentials = await this.getCredentials<{ baseUrl?: string }>('baackApi');
	return new BaackApi(
		(options) =>
			this.helpers.httpRequestWithAuthentication.call(
				this,
				'baackApi',
				options,
			) as Promise<IN8nHttpFullResponse>,
		credentials.baseUrl?.trim() || DEFAULT_BASE_URL,
		this.getNode(),
		apiOptions,
	);
}

/**
 * An error as n8n shows it, tied to the input item: the API layer's `NodeApiError` (with Baack's code, detail and
 * status) or a `NodeOperationError`, kept as they are; anything else becomes a `NodeOperationError`.
 */
export function nodeError(
	context: Context,
	error: unknown,
	itemIndex?: number,
): NodeApiError | NodeOperationError {
	if (error instanceof NodeApiError || error instanceof NodeOperationError) {
		if (itemIndex !== undefined && error.context.itemIndex === undefined)
			error.context.itemIndex = itemIndex;
		return error;
	}
	return new NodeOperationError(
		context.getNode(),
		error as Error,
		itemIndex === undefined ? {} : { itemIndex },
	);
}
