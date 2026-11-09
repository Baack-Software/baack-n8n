import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { listSearch, loadOptions } from './methods';
import type { OperationHandler } from './resources/common';
import { communityProperties, executeCommunity } from './resources/community';
import { contentProperties, executeContent } from './resources/content';
import { executeInvoice, invoiceProperties } from './resources/invoice';
import { executePeople, peopleProperties } from './resources/people';
import { executeProject, projectProperties } from './resources/project';
import { executeSales, salesProperties } from './resources/sales';
import { executeTask, taskProperties } from './resources/task';
import {
	executeSearch,
	executeWorkflow,
	searchProperties,
	workflowProperties,
} from './resources/workflow';
import { baackApi, nodeError } from './shared/context';

const HANDLERS: Record<string, OperationHandler> = {
	company: executePeople,
	contact: executePeople,
	deal: executeSales,
	entity: executeContent,
	invoice: executeInvoice,
	lead: executeSales,
	post: executeCommunity,
	project: executeProject,
	search: executeSearch,
	task: executeTask,
	thread: executeCommunity,
	workflow: executeWorkflow,
};

export class Baack implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Baack',
		name: 'baack',
		icon: { light: 'file:../../icons/baack.svg', dark: 'file:../../icons/baack.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Work with Baack tasks, projects, CRM records, content and community posts',
		defaults: { name: 'Baack' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'baackApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Company', value: 'company' },
					{
						name: 'Contact',
						value: 'contact',
						description: 'A person: an identity with a name, email and telephone',
					},
					{
						name: 'Content Entity',
						value: 'entity',
						description: 'A unit of content, such as a page',
					},
					{ name: 'Deal', value: 'deal' },
					{
						name: 'Invoice',
						value: 'invoice',
						description: 'A payment invoice, its lines and payments',
					},
					{ name: 'Lead', value: 'lead' },
					{ name: 'Message Thread', value: 'thread' },
					{ name: 'Project', value: 'project' },
					{ name: 'Search', value: 'search' },
					{ name: 'Task', value: 'task' },
					{ name: 'Thread Post', value: 'post' },
					{
						name: 'Workflow',
						value: 'workflow',
						description: 'A task workflow or sales pipeline, and its stages',
					},
				],
				default: 'task',
			},
			...taskProperties,
			...projectProperties,
			...salesProperties,
			...peopleProperties,
			...invoiceProperties,
			...contentProperties,
			...communityProperties,
			...workflowProperties,
			...searchProperties,
		],
	};

	methods = { listSearch, loadOptions };

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const api = await baackApi.call(this);

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const handler = HANDLERS[resource];
				if (!handler) {
					throw new NodeOperationError(this.getNode(), `Unknown resource "${resource}"`, {
						itemIndex: i,
					});
				}
				const result = await handler.call(this, api, operation, i);
				const records = Array.isArray(result) ? result : [result];
				for (const record of records) {
					returnData.push({ json: (record ?? {}) as IDataObject, pairedItem: { item: i } });
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				throw nodeError(this, error, i);
			}
		}

		return [returnData];
	}
}
