/**
 * The Baack API paths this package uses, as `@baack-software/baack-ts-client` names them. Copied rather than imported:
 * n8n community nodes may not have runtime dependencies.
 */
export const Endpoint = {
	CLIENT_CONTEXT: '/n/v1/clientcontext',
	COMPANIES: '/n/v1/companies',
	COMPANY: '/n/v1/company/',
	DEAL: '/n/v1/deal/',
	EMAIL: '/n/v1/email/',
	ENTITY: '/n/v1/entity/',
	ENTITY_VIEW: '/v/v1/entityview/',
	IDENTITY: '/n/v1/identity/',
	INVOICE_LINE: '/n/v1/invoiceline/',
	INVOICE_REMITTANCE: '/n/v1/invoiceremittance/',
	LEAD: '/n/v1/lead/',
	MESSAGE_THREAD: '/n/v1/messagethread/',
	PAYMENT_INVOICE: '/n/v1/paymentinvoice/',
	PERSON: '/n/v1/person/',
	PERSON_NAME: '/n/v1/personname/',
	PROJECT: '/n/v1/project/',
	SEARCH: '/n/v1/search/',
	TASK: '/n/v1/task/',
	TASK_LOG: '/n/v1/tasklog/',
	TASK_LOGS: '/n/v1/tasklogs/',
	TELEPHONE: '/n/v1/telephone/',
	THREAD_POST: '/n/v1/threadpost/',
	WEBHOOK_SUBSCRIPTION: '/n/v1/webhooksubscription/',
	WORKFLOW: '/n/v1/workflow/',

	// Content items
	BOOLEAN: '/n/v1/booleanitem/',
	DATE_TIME: '/n/v1/datetimeitem/',
	DOUBLE: '/n/v1/doubleitem/',
	IMAGE: '/n/v1/imageitem/',
	JSON: '/n/v1/jsonitem/',
	LAT_LONG: '/n/v1/latlongitem/',
	LINK: '/n/v1/linkitem/',
	LONG: '/n/v1/longitem/',
	MARKDOWN: '/n/v1/markdownitem/',
	MONEY: '/n/v1/moneyitem/',
	REFERENCE: '/n/v1/referenceitem/',
	TEMPLATE: '/n/v1/templateitem/',
	TEXT: '/n/v1/textitem/',

	// Read by a webhook trigger's subject
	ADDRESS: '/n/v1/address/',
	API_CLIENT: '/n/v1/apiclient/',
	CLIENT_IDENTIFIER: '/n/v1/clientidentifier/',
	ENTITY_LIST: '/n/v1/entitylist/',
	GROUP: '/n/v1/group/',
	GROUP_MEMBERSHIP: '/n/v1/groupmembership/',
	MESSAGE_THREAD_NOTIFICATION: '/n/v1/messagethreadnotification/',
	PERMISSION: '/n/v1/permission/',
	ROLE: '/n/v1/role/',
} as const;

/**
 * Appends a URN or path to an endpoint. Endpoints end with a slash and paths such as '/home' start with one, so drop
 * the duplicate, as the client does.
 */
export function join(endpoint: string, urn: string): string {
	// Encode a path such as '/about us' once; leave one already encoded as it is.
	const tail = /%[0-9a-f]{2}/i.test(urn) ? urn : encodeURI(urn);
	return endpoint.endsWith('/') && tail.startsWith('/')
		? endpoint + tail.slice(1)
		: endpoint + tail;
}
