import type { PaymentInvoice } from '@baack-software/baack-ts-client';
import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { Endpoint } from '../shared/endpoints';
import { moneyOfMinor, nowTimestamp, ref, toMinor } from '../shared/values';
import {
	CURRENCY_FIELD,
	limitOf,
	money,
	ownerField,
	ownerUrn,
	returnAllAndLimit,
	show,
	timestamp,
	urnField,
	type OperationHandler,
} from './common';
import { listOwned, removed, urnParameter } from './records';

const R = 'invoice';

const amount = (displayName: string, name: string, description: string): INodeProperties => ({
	displayName,
	name,
	type: 'number',
	typeOptions: { numberPrecision: 2 },
	default: 0,
	description: `${description}, in the invoice currency’s major units`,
});

const invoiceFields = (withCurrency: boolean): INodeProperties[] => [
	...(withCurrency ? [CURRENCY_FIELD] : []),
	amount('Discount', 'discount', 'The discount'),
	{ displayName: 'Due Date', name: 'dueTimestamp', type: 'dateTime', default: '' },
	{ displayName: 'Issued Date', name: 'issuedTimestamp', type: 'dateTime', default: '' },
	{
		displayName: 'Line Prices',
		name: 'lineItemTax',
		type: 'options',
		options: [
			{ name: 'Exclude Tax', value: 'EXCLUSIVE' },
			{ name: 'Include Tax', value: 'INCLUSIVE' },
			{ name: 'No Tax', value: 'NO_TAX' },
		],
		default: 'EXCLUSIVE',
		description: 'Whether the lines’ prices include tax',
	},
	{
		displayName: 'Recipient Company URN',
		name: 'recipientCompany',
		type: 'string',
		default: '',
		description: 'Who the invoice is made out by and paid to',
	},
	{ displayName: 'Recipient Identity URN', name: 'recipientIdentity', type: 'string', default: '' },
	{
		displayName: 'Remitter Company URN',
		name: 'remitterCompany',
		type: 'string',
		default: '',
		description: 'Who pays the invoice',
	},
	{ displayName: 'Remitter Identity URN', name: 'remitterIdentity', type: 'string', default: '' },
	{
		displayName: 'Status',
		name: 'status',
		type: 'options',
		options: [
			{ name: 'Authorised', value: 'AUTHORISED' },
			{ name: 'Draft', value: 'DRAFT' },
			{ name: 'In Review', value: 'IN_REVIEW' },
			{ name: 'Paid', value: 'PAID' },
			{ name: 'Pending Payment', value: 'PENDING' },
			{ name: 'Refunded', value: 'REFUNDED' },
			{ name: 'Voided', value: 'VOIDED' },
		],
		default: 'DRAFT',
	},
	amount('Subtotal', 'subTotal', 'The total before tax'),
	amount('Tax', 'tax', 'The tax'),
	amount('Total', 'total', 'The amount to pay'),
];

export const invoiceProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [R] } },
		options: [
			{
				name: 'Add Line',
				value: 'addLine',
				description: 'Add a line to an invoice',
				action: 'Add a line to an invoice',
			},
			{
				name: 'Create',
				value: 'create',
				description: 'Create a payment invoice',
				action: 'Create an invoice',
			},
			{
				name: 'Delete',
				value: 'delete',
				description: 'Delete an invoice',
				action: 'Delete an invoice',
			},
			{
				name: 'Get',
				value: 'get',
				description: 'Get an invoice with its lines and payments',
				action: 'Get an invoice',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				description: "List a company's invoices",
				action: 'Get many invoices',
			},
			{
				name: 'Record Payment',
				value: 'recordPayment',
				description: 'Record a payment received against an invoice, or a refund paid back',
				action: 'Record a payment against an invoice',
			},
			{
				name: 'Update',
				value: 'update',
				description: 'Change an invoice',
				action: 'Update an invoice',
			},
		],
		default: 'create',
	},
	ownerField(R, ['create', 'getAll']),
	urnField(R, ['get', 'delete', 'update', 'addLine', 'recordPayment'], 'Invoice URN'),
	{ ...CURRENCY_FIELD, required: true, displayOptions: show(R, ['create']) },
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		description: "Baack doesn't add up an invoice's lines or payments: set its amounts here",
		displayOptions: show(R, ['create']),
		options: invoiceFields(false),
	},
	{
		displayName: 'Update Fields',
		name: 'updateFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show(R, ['update']),
		options: invoiceFields(true),
	},

	// Add line
	{
		displayName: 'Description',
		name: 'description',
		type: 'string',
		required: true,
		default: '',
		displayOptions: show(R, ['addLine']),
	},
	{
		displayName: 'Quantity',
		name: 'quantity',
		type: 'number',
		typeOptions: { minValue: 0 },
		default: 1,
		displayOptions: show(R, ['addLine']),
	},
	{
		displayName: 'Unit Price',
		name: 'unitPrice',
		type: 'number',
		typeOptions: { numberPrecision: 2 },
		required: true,
		default: 0,
		description: 'In the invoice currency’s major units (pounds, not pence)',
		displayOptions: show(R, ['addLine']),
	},
	{
		displayName: 'Additional Fields',
		name: 'lineFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show(R, ['addLine']),
		options: [
			{
				displayName: 'Discount (%)',
				name: 'discountRate',
				type: 'number',
				typeOptions: { minValue: 0, maxValue: 100 },
				default: 0,
			},
			{ displayName: 'Item Code', name: 'itemCode', type: 'string', default: '' },
			{
				displayName: 'Line Number',
				name: 'lineNumber',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 1,
				description: 'Default: after the invoice’s last line',
			},
			{
				displayName: 'Tax Name',
				name: 'taxName',
				type: 'string',
				default: '',
				placeholder: 'e.g. VAT',
			},
			{
				displayName: 'Tax Rate (%)',
				name: 'taxRate',
				type: 'number',
				typeOptions: { minValue: 0, maxValue: 100 },
				default: 0,
				description: 'Applied to a taxable line’s price after discount',
			},
			{
				displayName: 'Taxability',
				name: 'taxability',
				type: 'options',
				options: [
					{ name: 'Non Taxable', value: 'NON_TAXABLE' },
					{ name: 'Not Applicable', value: 'NOT_APPLICABLE' },
					{ name: 'Partially Taxable', value: 'PARTIALLY_TAXABLE' },
					{ name: 'Tax Exempt', value: 'TAX_EXEMPT' },
					{ name: 'Taxable', value: 'TAXABLE' },
				],
				default: 'TAXABLE',
			},
		],
	},

	// Record payment
	{
		displayName: 'Amount',
		name: 'amount',
		type: 'number',
		typeOptions: { numberPrecision: 2 },
		required: true,
		default: 0,
		description: 'In the invoice currency’s major units (pounds, not pence)',
		displayOptions: show(R, ['recordPayment']),
	},
	{
		displayName: 'Additional Fields',
		name: 'paymentFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show(R, ['recordPayment']),
		options: [
			{
				displayName: 'Direction',
				name: 'remittanceDirection',
				type: 'options',
				options: [
					{ name: 'Payment Received', value: 'PAYMENT' },
					{ name: 'Refund Paid Back', value: 'REFUND' },
				],
				default: 'PAYMENT',
			},
			{
				displayName: 'Method',
				name: 'remittanceMethod',
				type: 'options',
				options: [
					{ name: 'Bank Transfer', value: 'BANK_TRANSFER' },
					{ name: 'Card Payment', value: 'CARD_PAYMENT' },
					{ name: 'Cash', value: 'CASH' },
					{ name: 'Direct Debit', value: 'DIRECT_DEBIT' },
					{ name: 'E-Wallet', value: 'E_WALLET' },
					{ name: 'Other', value: 'OTHER' },
				],
				default: 'BANK_TRANSFER',
			},
			{
				displayName: 'Received Date',
				name: 'receivedTimestamp',
				type: 'dateTime',
				default: '',
				description: 'Default: now',
			},
			{
				displayName: 'Reference',
				name: 'reference',
				type: 'string',
				default: '',
				description: 'The bank or card reference',
			},
			{
				displayName: 'Remitting Company URN',
				name: 'remittingCompany',
				type: 'string',
				default: '',
			},
			{
				displayName: 'Remitting Identity URN',
				name: 'remittingIdentity',
				type: 'string',
				default: '',
			},
			{
				displayName: 'Status',
				name: 'remittanceStatus',
				type: 'options',
				options: [
					{ name: 'Failed', value: 'FAILED' },
					{ name: 'Received', value: 'RECEIVED' },
					{ name: 'Reversed', value: 'REVERSED' },
				],
				default: 'RECEIVED',
			},
		],
	},
	...returnAllAndLimit(R, ['getAll']),
];

// ==========================================
// EXECUTION
// ==========================================

const AMOUNTS = ['subTotal', 'discount', 'tax', 'total'];
const DATES: Record<string, string> = { issuedTimestamp: 'Issued Date', dueTimestamp: 'Due Date' };

function invoiceChanges(
	this: IExecuteFunctions,
	fields: IDataObject,
	currency: string,
	i: number,
): IDataObject {
	const changes: IDataObject = {};
	for (const field of ['status', 'lineItemTax'])
		if (typeof fields[field] === 'string') changes[field] = fields[field];
	for (const field of AMOUNTS) {
		if (typeof fields[field] === 'number')
			changes[field] = money.call(this, fields[field], currency, i) as unknown as IDataObject;
	}
	for (const [field, label] of Object.entries(DATES)) {
		if (fields[field]) changes[field] = timestamp.call(this, fields[field], i, label);
	}
	for (const party of ['remitter', 'recipient'] as const) {
		const company = String(fields[`${party}Company`] ?? '').trim();
		const identity = String(fields[`${party}Identity`] ?? '').trim();
		if (company || identity)
			changes[party] = {
				company: company ? ref(company) : null,
				identity: identity ? ref(identity) : null,
			};
	}
	return changes;
}

/** A line's amounts in minor units, as the CRM module prices them: gross, less the discount, then tax on the net. */
export function priceLine(input: {
	quantity: number;
	unitPrice: number;
	currencyCode: string;
	discountRate?: number;
	taxRate?: number;
	taxable: boolean;
}): { unit: number; discount: number; price: number; tax: number } {
	const unit = toMinor(input.unitPrice, input.currencyCode);
	const gross = Math.round(unit * input.quantity);
	const discount = Math.round((gross * (input.discountRate ?? 0)) / 100);
	const price = gross - discount;
	const tax = input.taxable ? Math.round((price * (input.taxRate ?? 0)) / 100) : 0;
	return { unit, discount, price, tax };
}

const TAXED = new Set(['TAXABLE', 'PARTIALLY_TAXABLE']);

export const executeInvoice: OperationHandler = async function (this, api, operation, i) {
	if (operation === 'get')
		return api.read<IDataObject>(Endpoint.PAYMENT_INVOICE, urnParameter(this, i));
	if (operation === 'delete') return removed(api, Endpoint.PAYMENT_INVOICE, urnParameter(this, i));
	if (operation === 'getAll') {
		return listOwned(
			api,
			Endpoint.PAYMENT_INVOICE,
			'PAYMENT_INVOICE',
			await ownerUrn.call(this, api, i),
			limitOf.call(this, i),
		);
	}

	if (operation === 'create') {
		const currency = String(this.getNodeParameter('currencyCode', i)).trim().toUpperCase();
		const fields = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
		return api.create<IDataObject>(Endpoint.PAYMENT_INVOICE, {
			owner: ref(await ownerUrn.call(this, api, i)),
			status: 'DRAFT',
			lineItemTax: 'EXCLUSIVE',
			currencyCode: currency,
			...invoiceChanges.call(this, fields, currency, i),
		});
	}

	const target = urnParameter(this, i);
	const invoice = await api.read<PaymentInvoice & IDataObject>(Endpoint.PAYMENT_INVOICE, target);
	const currency = invoice.currencyCode || 'GBP';

	if (operation === 'update') {
		const fields = this.getNodeParameter('updateFields', i, {}) as IDataObject;
		const code =
			typeof fields.currencyCode === 'string' && fields.currencyCode.trim()
				? fields.currencyCode.trim().toUpperCase()
				: currency;
		// Lines and remittances are ignored on update: they're made on their own endpoints.
		const current: IDataObject = { ...invoice };
		delete current.lines;
		delete current.remittances;
		await api.update(Endpoint.PAYMENT_INVOICE, target, {
			...current,
			urn: target,
			currencyCode: code,
			...invoiceChanges.call(this, fields, code, i),
		});
		return api.read<IDataObject>(Endpoint.PAYMENT_INVOICE, target);
	}

	if (operation === 'addLine') {
		const fields = this.getNodeParameter('lineFields', i, {}) as IDataObject;
		const taxability = (fields.taxability as string | undefined) ?? 'TAXABLE';
		const quantity = this.getNodeParameter('quantity', i, 1) as number;
		const unitPrice = this.getNodeParameter('unitPrice', i) as number;
		const priced = priceLine({
			quantity,
			unitPrice,
			currencyCode: currency,
			discountRate: fields.discountRate as number | undefined,
			taxRate: fields.taxRate as number | undefined,
			taxable: TAXED.has(taxability),
		});
		const lastLine = Math.max(0, ...(invoice.lines ?? []).map((line) => line.lineNumber ?? 0));
		const body: IDataObject = {
			paymentInvoice: ref(target),
			lineNumber: (fields.lineNumber as number | undefined) ?? lastLine + 1,
			description: String(this.getNodeParameter('description', i)).trim(),
			quantity,
			unitPrice,
			price: moneyOfMinor(priced.price, currency) as unknown as IDataObject,
			tax: moneyOfMinor(priced.tax, currency) as unknown as IDataObject,
			taxability,
		};
		if (fields.itemCode) body.itemCode = fields.itemCode;
		if (fields.taxName) body.taxName = fields.taxName;
		if (fields.discountRate) {
			body.discountRate = fields.discountRate;
			body.discountPrice = moneyOfMinor(priced.discount, currency) as unknown as IDataObject;
		}
		return api.create<IDataObject>(Endpoint.INVOICE_LINE, body);
	}

	if (operation === 'recordPayment') {
		const fields = this.getNodeParameter('paymentFields', i, {}) as IDataObject;
		const body: IDataObject = {
			paymentInvoice: ref(target),
			remittanceDirection: fields.remittanceDirection ?? 'PAYMENT',
			remittanceStatus: fields.remittanceStatus ?? 'RECEIVED',
			remittanceMethod: fields.remittanceMethod ?? 'BANK_TRANSFER',
			value: money.call(
				this,
				this.getNodeParameter('amount', i) as number,
				currency,
				i,
			) as unknown as IDataObject,
			receivedTimestamp: fields.receivedTimestamp
				? timestamp.call(this, fields.receivedTimestamp, i, 'Received Date')
				: nowTimestamp(),
		};
		if (fields.reference) body.reference = fields.reference;
		if (fields.remittingCompany) body.remittingCompany = ref(String(fields.remittingCompany));
		if (fields.remittingIdentity) body.remittingIdentity = ref(String(fields.remittingIdentity));
		return api.create<IDataObject>(Endpoint.INVOICE_REMITTANCE, body);
	}

	throw new NodeOperationError(this.getNode(), `Unknown invoice operation "${operation}"`, {
		itemIndex: i,
	});
};
