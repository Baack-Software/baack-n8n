import type { ThreadPost } from '@baack-software/baack-ts-client';
import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { Endpoint } from '../shared/endpoints';
import { ref, urnOf } from '../shared/values';
import { show, urnField, type OperationHandler } from './common';
import { removed, urnParameter } from './records';

const THREAD = 'thread';
const POST = 'post';

/** Most characters a post may have, as baack-ts-communities checks. */
export const MAX_POST_LENGTH = 10000;

export const communityProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [THREAD] } },
		options: [
			{
				name: 'Get',
				value: 'get',
				description: 'Get a message thread with a page of its posts',
				action: 'Get a message thread',
			},
		],
		default: 'get',
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [POST] } },
		options: [
			{
				name: 'Create',
				value: 'create',
				description: 'Post to a message thread',
				action: 'Create a post',
			},
			{ name: 'Delete', value: 'delete', description: 'Delete a post', action: 'Delete a post' },
			{ name: 'Get', value: 'get', description: 'Get a post', action: 'Get a post' },
			{
				name: 'Update',
				value: 'update',
				description: 'Change a post’s text',
				action: 'Update a post',
			},
		],
		default: 'create',
	},
	urnField(THREAD, ['get'], 'Thread URN'),
	{
		displayName: 'Options',
		name: 'threadOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show(THREAD, ['get']),
		options: [
			{
				displayName: 'Page After',
				name: 'after',
				type: 'string',
				default: '',
				description: 'The `pagination.after` of a page read before, to read the next page of posts',
			},
		],
	},
	urnField(POST, ['create'], 'Thread URN', 'thread'),
	urnField(POST, ['get', 'delete', 'update'], 'Post URN'),
	{
		displayName: 'Content',
		name: 'content',
		type: 'string',
		typeOptions: { rows: 4 },
		required: true,
		default: '',
		description: `The post's text, up to ${MAX_POST_LENGTH} characters`,
		displayOptions: show(POST, ['create', 'update']),
	},
	{
		displayName: 'Additional Fields',
		name: 'postFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show(POST, ['create']),
		options: [
			{
				displayName: 'Author Identity URN',
				name: 'author',
				type: 'string',
				default: '',
				description:
					"Who posts: an identity in the thread's company, such as the identity an API client posts for",
			},
			{ displayName: 'Reply To Post URN', name: 'replyTo', type: 'string', default: '' },
		],
	},
];

function content(this: IExecuteFunctions, i: number): string {
	const text = String(this.getNodeParameter('content', i)).trim();
	if (!text)
		throw new NodeOperationError(this.getNode(), 'A post needs some text', { itemIndex: i });
	if (text.length > MAX_POST_LENGTH) {
		throw new NodeOperationError(
			this.getNode(),
			`A post can have at most ${MAX_POST_LENGTH} characters`,
			{ itemIndex: i },
		);
	}
	return text;
}

export const executeCommunity: OperationHandler = async function (this, api, operation, i) {
	const resource = this.getNodeParameter('resource', i) as string;

	if (resource === THREAD && operation === 'get') {
		const options = this.getNodeParameter('threadOptions', i, {}) as IDataObject;
		const after =
			typeof options.after === 'string' && options.after.trim()
				? { after: options.after.trim() }
				: undefined;
		return api.read<IDataObject>(Endpoint.MESSAGE_THREAD, urnParameter(this, i), after);
	}

	if (resource === POST) {
		if (operation === 'get')
			return api.read<IDataObject>(Endpoint.THREAD_POST, urnParameter(this, i));
		if (operation === 'delete') return removed(api, Endpoint.THREAD_POST, urnParameter(this, i));
		if (operation === 'create') {
			const fields = this.getNodeParameter('postFields', i, {}) as IDataObject;
			const body: IDataObject = {
				messageThread: ref(urnParameter(this, i, 'thread')),
				content: content.call(this, i),
			};
			if (typeof fields.author === 'string' && fields.author.trim())
				body.authorIdentity = ref(fields.author);
			if (typeof fields.replyTo === 'string' && fields.replyTo.trim())
				body.replyTo = ref(fields.replyTo);
			return api.create<IDataObject>(Endpoint.THREAD_POST, body);
		}
		if (operation === 'update') {
			const urn = urnParameter(this, i);
			const current = await api.read<ThreadPost>(Endpoint.THREAD_POST, urn);
			const body: IDataObject = { urn, content: content.call(this, i) };
			const thread = urnOf(current.messageThread);
			const author = urnOf(current.authorIdentity);
			const replyTo = urnOf(current.replyTo);
			if (thread) body.messageThread = ref(thread);
			if (author) body.authorIdentity = ref(author);
			if (replyTo) body.replyTo = ref(replyTo);
			return api.update<IDataObject>(Endpoint.THREAD_POST, urn, body);
		}
	}

	throw new NodeOperationError(this.getNode(), `Unknown ${resource} operation "${operation}"`, {
		itemIndex: i,
	});
};
