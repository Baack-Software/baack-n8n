import type { IDataObject, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { Endpoint } from '../shared/endpoints';
import { ref } from '../shared/values';
import {
	limitOf,
	ownerField,
	ownerUrn,
	returnAllAndLimit,
	show,
	timestamp,
	urnField,
	type OperationHandler,
} from './common';
import { listOwned, removed, urnParameter } from './records';

const R = 'project';

export const projectProperties: INodeProperties[] = [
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
				description: 'Create a project',
				action: 'Create a project',
			},
			{
				name: 'Delete',
				value: 'delete',
				description: 'Delete a project',
				action: 'Delete a project',
			},
			{ name: 'Get', value: 'get', description: 'Get a project', action: 'Get a project' },
			{
				name: 'Get Many',
				value: 'getAll',
				description: "List a company's projects",
				action: 'Get many projects',
			},
			{
				name: 'Update',
				value: 'update',
				description: 'Change a project',
				action: 'Update a project',
			},
		],
		default: 'create',
	},
	ownerField(R, ['create', 'getAll']),
	urnField(R, ['get', 'delete', 'update'], 'Project URN'),
	{
		displayName: 'Name',
		name: 'name',
		type: 'string',
		required: true,
		default: '',
		displayOptions: show(R, ['create']),
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show(R, ['create']),
		options: [{ displayName: 'Due Date', name: 'dueTimestamp', type: 'dateTime', default: '' }],
	},
	{
		displayName: 'Update Fields',
		name: 'updateFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show(R, ['update']),
		options: [
			{ displayName: 'Due Date', name: 'dueTimestamp', type: 'dateTime', default: '' },
			{ displayName: 'Name', name: 'name', type: 'string', default: '' },
		],
	},
	...returnAllAndLimit(R, ['getAll']),
];

export const executeProject: OperationHandler = async function (this, api, operation, i) {
	if (operation === 'get') return api.read<IDataObject>(Endpoint.PROJECT, urnParameter(this, i));
	if (operation === 'delete') return removed(api, Endpoint.PROJECT, urnParameter(this, i));
	if (operation === 'getAll') {
		return listOwned(
			api,
			Endpoint.PROJECT,
			'PROJECT',
			await ownerUrn.call(this, api, i),
			limitOf.call(this, i),
		);
	}
	if (operation === 'create') {
		const fields = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
		const body: IDataObject = {
			owner: ref(await ownerUrn.call(this, api, i)),
			name: this.getNodeParameter('name', i) as string,
		};
		if (fields.dueTimestamp)
			body.dueTimestamp = timestamp.call(this, fields.dueTimestamp, i, 'Due Date');
		return api.create<IDataObject>(Endpoint.PROJECT, body);
	}
	if (operation === 'update') {
		const fields = this.getNodeParameter('updateFields', i, {}) as IDataObject;
		const changes: IDataObject = {};
		if (fields.name) changes.name = fields.name;
		if (fields.dueTimestamp)
			changes.dueTimestamp = timestamp.call(this, fields.dueTimestamp, i, 'Due Date');
		return api.merge<IDataObject>(Endpoint.PROJECT, urnParameter(this, i), changes);
	}
	throw new NodeOperationError(this.getNode(), `Unknown project operation "${operation}"`, {
		itemIndex: i,
	});
};
