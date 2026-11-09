import type { Task, TaskLog } from '@baack-software/baack-ts-client';
import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { Endpoint } from '../shared/endpoints';
import { ref, refs, urnList, urnOf, type Ref } from '../shared/values';
import {
	given,
	limitOf,
	ownerField,
	ownerUrn,
	pickerField,
	returnAllAndLimit,
	show,
	timestamp,
	urnField,
	urnsField,
	type OperationHandler,
} from './common';

const R = 'task';

const STATUS_OPTIONS = [
	{ name: 'Blocked', value: 'BLOCKED' },
	{ name: 'Closed', value: 'CLOSED' },
	{ name: 'Completed', value: 'COMPLETED' },
	{ name: 'In Progress', value: 'IN_PROGRESS' },
	{ name: 'Pending', value: 'PENDING' },
];

const PRIORITY_OPTIONS = [
	{ name: 'Critical', value: 'CRITICAL' },
	{ name: 'High', value: 'HIGH' },
	{ name: 'Low', value: 'LOW' },
	{ name: 'Medium', value: 'MEDIUM' },
	{ name: 'None', value: 'NONE' },
];

/** The task's lists of links, which an update sends whole. */
const LIST_FIELDS = [
	'blockedBy',
	'blocking',
	'associatedTasks',
	'associatedEntities',
	'associatedIdentities',
	'associatedCompanies',
] as const;
type ListField = (typeof LIST_FIELDS)[number];

const RELATION_OPTIONS = [
	{ name: 'Associated Company', value: 'associatedCompanies' },
	{ name: 'Associated Entity', value: 'associatedEntities' },
	{ name: 'Associated Identity', value: 'associatedIdentities' },
	{ name: 'Associated Task', value: 'associatedTasks' },
	{ name: 'Blocked By Task', value: 'blockedBy' },
	{ name: 'Blocking Task', value: 'blocking' },
];

export const TITLE_MAX_LENGTH = 1024;
export const DESCRIPTION_MAX_LENGTH = 65536;

/** Statuses of a task still to be done. */
const FINISHED = new Set(['COMPLETED', 'CLOSED']);

const ACTOR_FIELD: INodeProperties = {
	displayName: 'Act As Identity URN',
	name: 'actor',
	type: 'string',
	default: '',
	description:
		"The identity the change is attributed to in the task's activity log. It doesn't assign the task.",
};

const scalarFields = (creating: boolean): INodeProperties[] => [
	pickerField('Assignee Name or ID', 'assignee', 'getIdentities'),
	{
		displayName: 'Description',
		name: 'description',
		type: 'string',
		typeOptions: { rows: 4 },
		default: '',
	},
	{ displayName: 'Due Date', name: 'dueTimestamp', type: 'dateTime', default: '' },
	{
		displayName: 'Priority',
		name: 'priority',
		type: 'options',
		options: PRIORITY_OPTIONS,
		default: 'NONE',
	},
	pickerField('Project Name or ID', 'project', 'getProjects'),
	{
		displayName: 'Status',
		name: 'status',
		type: 'options',
		options: STATUS_OPTIONS,
		default: 'PENDING',
	},
	...(creating
		? []
		: [{ displayName: 'Title', name: 'title', type: 'string', default: '' } as INodeProperties]),
	pickerField('Workflow Stage Name or ID', 'workflowStage', 'getWorkflowStages'),
];

export const taskProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [R] } },
		options: [
			{
				name: 'Add Comment',
				value: 'addComment',
				description: "Add a comment to a task's activity log",
				action: 'Add a comment to a task',
			},
			{ name: 'Create', value: 'create', description: 'Create a task', action: 'Create a task' },
			{ name: 'Delete', value: 'delete', description: 'Delete a task', action: 'Delete a task' },
			{ name: 'Get', value: 'get', description: 'Get a task', action: 'Get a task' },
			{
				name: 'Get Activity',
				value: 'getActivity',
				description: "Get a task's activity log, newest first",
				action: 'Get the activity of a task',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				description: "List a company's tasks",
				action: 'Get many tasks',
			},
			{
				name: 'Update',
				value: 'update',
				description: 'Change a task, keeping what isn’t changed',
				action: 'Update a task',
			},
		],
		default: 'create',
	},

	ownerField(R, ['create', 'getAll']),
	urnField(R, ['get', 'delete', 'update', 'addComment', 'getActivity'], 'Task URN'),

	// Create
	{
		displayName: 'Title',
		name: 'title',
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
		options: [
			ACTOR_FIELD,
			...scalarFields(true).slice(0, 1),
			urnsField('Associated Company URNs', 'associatedCompanies', 'Companies the task is about'),
			urnsField(
				'Associated Entity URNs',
				'associatedEntities',
				'Content entities the task is about',
			),
			urnsField('Associated Identity URNs', 'associatedIdentities', 'People the task is about'),
			urnsField('Associated Task URNs', 'associatedTasks', 'Related tasks'),
			urnsField('Blocked By Task URNs', 'blockedBy', 'Tasks that must finish first'),
			urnsField('Blocking Task URNs', 'blocking', 'Tasks waiting on this one'),
			...scalarFields(true).slice(1),
		],
	},

	// Update
	{
		displayName: 'Update Fields',
		name: 'updateFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show(R, ['update']),
		options: [
			...scalarFields(false).slice(0, 1),
			{
				displayName: 'Clear Fields',
				name: 'clear',
				type: 'multiOptions',
				default: [],
				description: 'Fields to empty',
				options: [
					{ name: 'Assignee', value: 'assignee' },
					{ name: 'Due Date', value: 'dueTimestamp' },
					{ name: 'Project', value: 'project' },
					{ name: 'Workflow Stage', value: 'workflowStage' },
				],
			},
			...scalarFields(false).slice(1),
		],
	},
	{
		displayName: 'Relations',
		name: 'relations',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true },
		placeholder: 'Add Relation Change',
		default: {},
		description:
			"Links to add to or remove from the task's lists. They're applied to the lists as they are when the update is sent.",
		displayOptions: show(R, ['update']),
		options: [
			{
				displayName: 'Add',
				name: 'add',
				values: [
					{
						displayName: 'Relation',
						name: 'relation',
						type: 'options',
						options: RELATION_OPTIONS,
						default: 'blockedBy',
					},
					{ displayName: 'URNs', name: 'urns', type: 'string', default: '' },
				],
			},
			{
				displayName: 'Remove',
				name: 'remove',
				values: [
					{
						displayName: 'Relation',
						name: 'relation',
						type: 'options',
						options: RELATION_OPTIONS,
						default: 'blockedBy',
					},
					{ displayName: 'URNs', name: 'urns', type: 'string', default: '' },
				],
			},
		],
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show(R, ['update']),
		options: [ACTOR_FIELD],
	},

	// Comment
	{
		displayName: 'Comment',
		name: 'comment',
		type: 'string',
		typeOptions: { rows: 4 },
		required: true,
		default: '',
		displayOptions: show(R, ['addComment']),
	},
	{
		displayName: 'Options',
		name: 'commentOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show(R, ['addComment']),
		options: [
			{ ...ACTOR_FIELD, description: 'The identity making the comment' },
			{
				displayName: 'Reply To Log URN',
				name: 'replyTo',
				type: 'string',
				default: '',
				description: 'The activity log entry this comment replies to',
			},
		],
	},

	// Get Many
	...returnAllAndLimit(R, ['getAll', 'getActivity']),
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: show(R, ['getAll']),
		options: [
			pickerField('Assignee Name or ID', 'assignee', 'getIdentities'),
			{
				displayName: 'Open Only',
				name: 'openOnly',
				type: 'boolean',
				default: false,
				description: 'Whether to return only tasks that are neither completed nor closed',
			},
			{
				displayName: 'Priority',
				name: 'priority',
				type: 'multiOptions',
				options: PRIORITY_OPTIONS,
				default: [],
			},
			pickerField('Project Name or ID', 'project', 'getProjects'),
			{
				displayName: 'Related To Entity URN',
				name: 'entity',
				type: 'string',
				default: '',
				description:
					'Only tasks associated with this content entity. Baack searches in its context, so this is fast for a large company.',
			},
			{
				displayName: 'Status',
				name: 'status',
				type: 'multiOptions',
				options: STATUS_OPTIONS,
				default: [],
			},
		],
	},
];

// ==========================================
// EXECUTION
// ==========================================

type Link = Ref | null;

/** A task change: a field set, a link cleared with null, or a list as it should be sent. */
export interface TaskChanges {
	title?: string;
	description?: string;
	status?: string;
	priority?: string;
	dueTimestamp?: string | null;
	assignee?: Link;
	project?: Link;
	workflowStage?: Link;
	blockedBy?: Ref[];
	blocking?: Ref[];
	associatedTasks?: Ref[];
	associatedEntities?: Ref[];
	associatedIdentities?: Ref[];
	associatedCompanies?: Ref[];
	identityForLogs?: Ref;
}

/** What the API's rules refuse, so a bad change fails before it's sent. Empty when the task is fine. */
export function taskProblems(task: TaskChanges & { urn?: string }, creating: boolean): string[] {
	const problems: string[] = [];
	if (task.title !== undefined || creating) {
		const title = task.title?.trim() ?? '';
		if (!title) problems.push('A task needs a title');
		else if (title.length > TITLE_MAX_LENGTH)
			problems.push(`The title is longer than ${TITLE_MAX_LENGTH} characters`);
	}
	if ((task.description?.length ?? 0) > DESCRIPTION_MAX_LENGTH) {
		problems.push(`The description is longer than ${DESCRIPTION_MAX_LENGTH} characters`);
	}
	const blockedBy = new Set((task.blockedBy ?? []).map((item) => item.urn));
	if (
		task.urn &&
		(blockedBy.has(task.urn) || task.blocking?.some((item) => item.urn === task.urn))
	) {
		problems.push('A task cannot block itself');
	}
	if (task.blocking?.some((item) => blockedBy.has(item.urn))) {
		problems.push('A task cannot both block and be blocked by the same task');
	}
	return problems;
}

const bare = (list: readonly { urn?: string | null }[] | null | undefined): Ref[] =>
	(list ?? []).flatMap((item) => (item?.urn ? [{ urn: item.urn }] : []));

/**
 * The update body that stores `task` with `changes` applied, as baack-ts-tasks builds it: the API stores the task as
 * an update sends it, so every field is sent; a null change clears a link or the due date.
 */
export function taskUpdateBody(task: Task, changes: TaskChanges): IDataObject {
	const owner = urnOf(task.owner);
	if (!owner) throw new TypeError(`Task ${task.urn} has no owner, which every update must send`);
	const body: IDataObject = {
		urn: task.urn,
		owner: { urn: owner },
		status: changes.status ?? task.status,
		priority: changes.priority ?? task.priority,
		title: changes.title ?? task.title,
		description: changes.description ?? task.description ?? '',
	};
	for (const field of LIST_FIELDS) body[field] = changes[field] ?? bare(task[field]);
	for (const field of ['assignee', 'project', 'workflowStage'] as const) {
		const change = changes[field];
		const urn = change === undefined ? urnOf(task[field]) : change?.urn;
		if (urn) body[field] = { urn };
		else if (change === null) body[field] = null;
	}
	const due = changes.dueTimestamp === undefined ? task.dueTimestamp : changes.dueTimestamp;
	if (due) body.dueTimestamp = due;
	else if (changes.dueTimestamp === null) body.dueTimestamp = null;
	if (changes.identityForLogs) body.identityForLogs = changes.identityForLogs;
	return body;
}

/** A list with the URNs added, keeping its order, and without the URNs removed. */
export function changeList(
	list: readonly Ref[],
	add: readonly string[],
	remove: readonly string[],
): Ref[] {
	const removed = new Set(remove);
	const kept = list.filter((item) => !removed.has(item.urn));
	const present = new Set(kept.map((item) => item.urn));
	return [...kept, ...add.filter((urn) => !present.has(urn) && !removed.has(urn)).map(ref)];
}

function scalarChanges(
	this: IExecuteFunctions,
	fields: IDataObject,
	itemIndex: number,
): TaskChanges {
	const changes: TaskChanges = {};
	for (const field of ['title', 'description', 'status', 'priority'] as const) {
		if (typeof fields[field] === 'string' && (fields[field] !== '' || field === 'description')) {
			changes[field] = fields[field] as string;
		}
	}
	for (const field of ['assignee', 'project', 'workflowStage'] as const) {
		if (typeof fields[field] === 'string' && fields[field])
			changes[field] = ref(fields[field] as string);
	}
	if (fields.dueTimestamp)
		changes.dueTimestamp = timestamp.call(this, fields.dueTimestamp, itemIndex, 'Due Date');
	for (const field of (fields.clear as string[] | undefined) ?? []) {
		(changes as Record<string, unknown>)[field] = null;
	}
	if (typeof fields.actor === 'string' && fields.actor.trim())
		changes.identityForLogs = ref(fields.actor);
	return changes;
}

function check(
	this: IExecuteFunctions,
	task: TaskChanges & { urn?: string },
	creating: boolean,
	itemIndex: number,
) {
	const problems = taskProblems(task, creating);
	if (problems.length > 0)
		throw new NodeOperationError(this.getNode(), problems.join('. '), { itemIndex });
}

export const executeTask: OperationHandler = async function (this, api, operation, i) {
	if (operation === 'get') return api.read<IDataObject>(Endpoint.TASK, urn(this, i));

	if (operation === 'delete') {
		const target = urn(this, i);
		await api.delete(Endpoint.TASK, target);
		return { urn: target, deleted: true };
	}

	if (operation === 'create') {
		const fields = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
		const changes = scalarChanges.call(
			this,
			{ ...fields, title: this.getNodeParameter('title', i) },
			i,
		);
		const body: IDataObject = {
			owner: ref(await ownerUrn.call(this, api, i)),
			status: 'PENDING',
			priority: 'NONE',
			description: '',
			...changes,
		};
		for (const field of LIST_FIELDS) body[field] = refs(fields[field]);
		check.call(this, body as TaskChanges, true, i);
		return api.create<IDataObject>(Endpoint.TASK, body);
	}

	if (operation === 'update') {
		const target = urn(this, i);
		const fields = this.getNodeParameter('updateFields', i, {}) as IDataObject;
		const options = this.getNodeParameter('options', i, {}) as IDataObject;
		const relations = this.getNodeParameter('relations', i, {}) as {
			add?: { relation: ListField; urns: string }[];
			remove?: { relation: ListField; urns: string }[];
		};
		const changes = scalarChanges.call(this, { ...fields, actor: options.actor }, i);
		const current = await api.read<Task>(Endpoint.TASK, target);
		for (const field of LIST_FIELDS) {
			const add = (relations.add ?? [])
				.filter((r) => r.relation === field)
				.flatMap((r) => urnList(r.urns));
			const remove = (relations.remove ?? [])
				.filter((r) => r.relation === field)
				.flatMap((r) => urnList(r.urns));
			if (add.length || remove.length)
				changes[field] = changeList(bare(current[field]), add, remove);
		}
		check.call(this, { ...changes, urn: target }, false, i);
		return api.update<IDataObject>(Endpoint.TASK, target, taskUpdateBody(current, changes));
	}

	if (operation === 'addComment') {
		const options = this.getNodeParameter('commentOptions', i, {}) as IDataObject;
		const body: IDataObject = {
			task: ref(urn(this, i)),
			activity: 'COMMENT_ADDED',
			comment: this.getNodeParameter('comment', i) as string,
		};
		if (typeof options.actor === 'string' && options.actor.trim())
			body.identity = ref(options.actor);
		if (typeof options.replyTo === 'string' && options.replyTo.trim())
			body.replyTo = ref(options.replyTo);
		return api.create<IDataObject>(Endpoint.TASK_LOG, body);
	}

	if (operation === 'getActivity') {
		const limit = limitOf.call(this, i) ?? Number.POSITIVE_INFINITY;
		const logs: TaskLog[] = [];
		let after: string | undefined;
		do {
			const page = await api.read<{
				logs?: TaskLog[];
				pagination?: { isMorePages?: boolean; after?: string | null };
			}>(Endpoint.TASK_LOGS, urn(this, i), after === undefined ? undefined : { after });
			logs.push(...(page?.logs ?? []));
			after = page?.pagination?.isMorePages ? (page.pagination.after ?? undefined) : undefined;
		} while (after !== undefined && logs.length < limit);
		return logs.slice(0, limit) as unknown as IDataObject[];
	}

	if (operation === 'getAll') {
		const owner = await ownerUrn.call(this, api, i);
		const filters = given(this.getNodeParameter('filters', i, {}) as IDataObject);
		const limit = limitOf.call(this, i);
		const entity = typeof filters.entity === 'string' ? filters.entity.trim() : '';
		const found = await api.search({
			owner,
			scopes: ['TASK'],
			...(entity ? { context: { entities: [{ urn: entity }] } } : {}),
		});
		const statuses = new Set(filters.status as string[] | undefined);
		const priorities = new Set(filters.priority as string[] | undefined);
		const keep = (task: Task) =>
			(!filters.openOnly || !FINISHED.has(task.status)) &&
			(statuses.size === 0 || statuses.has(task.status)) &&
			(priorities.size === 0 || priorities.has(task.priority)) &&
			(!filters.assignee || urnOf(task.assignee) === filters.assignee) &&
			(!filters.project || urnOf(task.project) === filters.project);
		const urns = found.filter((item) => item.type === 'TASK').map((item) => item.urn);
		return (await api.readEach<Task>(Endpoint.TASK, urns, {
			max: limit,
			keep,
		})) as unknown as IDataObject[];
	}

	throw new NodeOperationError(this.getNode(), `Unknown task operation "${operation}"`, {
		itemIndex: i,
	});
};

function urn(context: IExecuteFunctions, itemIndex: number): string {
	return String(context.getNodeParameter('urn', itemIndex)).trim();
}
