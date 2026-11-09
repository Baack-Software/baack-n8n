import type { Money } from '@baack-software/baack-ts-client';

/** A link to a record, as the API takes it: only the URN is stored. */
export interface Ref {
	urn: string;
}

export const ref = (urn: string): Ref => ({ urn: urn.trim() });

/**
 * URNs from a parameter: a list, or text with URNs separated by commas, spaces or new lines. Empty entries and
 * repeats are dropped.
 */
export function urnList(value: unknown): string[] {
	const raw = Array.isArray(value)
		? value.map(String)
		: typeof value === 'string'
			? value.split(/[\s,]+/)
			: [];
	return [...new Set(raw.map((urn) => urn.trim()).filter(Boolean))];
}

export const refs = (value: unknown): Ref[] => urnList(value).map(ref);

/** The URN of a link, or undefined when the API answered an empty link (`{ "urn": "" }`). */
export function urnOf(value: unknown): string | undefined {
	const urn =
		value !== null && typeof value === 'object' ? (value as { urn?: unknown }).urn : undefined;
	return typeof urn === 'string' && urn !== '' ? urn : undefined;
}

// ==========================================
// TIMESTAMPS
// ==========================================

const ZONED = /(Z|[+-]\d{2}:?\d{2})$/i;
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?)?$/;

/**
 * A date as the Baack API takes it: UTC with milliseconds and no zone, such as `2026-11-09T14:02:00.000`.
 *
 * A value with a zone (`Z`, `+01:00`) is converted to UTC. A value without one, as n8n's date picker gives it, is read
 * in `timeZone` (the workflow's), as n8n's own nodes read it. Throws on a value that isn't a date.
 */
export function toBaackTimestamp(value: unknown, timeZone = 'UTC'): string {
	if (value instanceof Date) return format(value);
	const text = String(value ?? '').trim();
	if (ZONED.test(text)) {
		const date = new Date(text);
		if (!Number.isNaN(date.getTime())) return format(date);
	}
	const match = LOCAL.exec(text);
	if (!match) throw new TypeError(`"${text}" isn't a date`);
	const [, year, month, day, hour = '0', minute = '0', second = '0', fraction = '0'] = match;
	const wall = Date.UTC(
		+year!,
		+month! - 1,
		+day!,
		+hour,
		+minute,
		+second,
		Number(fraction.padEnd(3, '0').slice(0, 3)),
	);
	if (Number.isNaN(wall)) throw new TypeError(`"${text}" isn't a date`);
	return format(new Date(wall - zoneOffset(wall, timeZone)));
}

function format(date: Date): string {
	if (Number.isNaN(date.getTime())) throw new TypeError("That isn't a date");
	return date.toISOString().slice(0, 23);
}

/**
 * How far `timeZone`'s clock is ahead of UTC, in ms, at about the wall-clock time `wall` (read as if UTC). Checked
 * twice so a time just after a daylight saving change gets the offset in force then.
 */
function zoneOffset(wall: number, timeZone: string): number {
	const offsetAt = (instant: number): number => {
		const parts = new Intl.DateTimeFormat('en-US', {
			timeZone,
			hourCycle: 'h23',
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit',
		}).formatToParts(new Date(instant));
		const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
		const asUtc = Date.UTC(
			part('year'),
			part('month') - 1,
			part('day'),
			part('hour'),
			part('minute'),
			part('second'),
		);
		return asUtc - Math.floor(instant / 1000) * 1000;
	};
	const first = offsetAt(wall);
	const second = offsetAt(wall - first);
	return first === second ? first : second;
}

/** Now, as a Baack timestamp. */
export const nowTimestamp = (): string => format(new Date());

/** A Baack timestamp `days` from now. */
export const timestampInDays = (days: number): string =>
	format(new Date(Date.now() + days * 86_400_000));

/** A Baack timestamp (UTC, no zone) as a Date. */
export function parseTimestamp(value: unknown): Date | undefined {
	if (typeof value !== 'string' || value.trim() === '') return undefined;
	const text = value.trim();
	const date = new Date(ZONED.test(text) ? text : `${text}Z`);
	return Number.isNaN(date.getTime()) ? undefined : date;
}

// ==========================================
// MONEY
// ==========================================

/** The decimal places of a currency, from `Intl`: 2 for GBP, 0 for JPY. */
export function fractionDigits(currencyCode: string): number {
	// Intl refuses a code that isn't three letters, and accepts any that is.
	if (!/^[a-z]{3}$/i.test(currencyCode))
		throw new TypeError(`"${currencyCode}" isn't an ISO 4217 currency code`);
	return (
		new Intl.NumberFormat('en', { style: 'currency', currency: currencyCode }).resolvedOptions()
			.maximumFractionDigits ?? 2
	);
}

/** An amount in major units (1250.5 pounds) as minor units (125050 pence). */
export function toMinor(amount: number, currencyCode: string): number {
	if (!Number.isFinite(amount)) throw new TypeError(`${amount} isn't an amount`);
	return Math.round(amount * 10 ** fractionDigits(currencyCode));
}

/** An amount in major units as the API's Money: its currency and its value in minor units. */
export function toMoney(amount: number, currencyCode: string): Money {
	const code = currencyCode.trim().toUpperCase();
	return { currencyCode: code, unitValue: toMinor(amount, code) };
}

/** Minor units as Money. */
export const moneyOfMinor = (minor: number, currencyCode: string): Money => ({
	currencyCode,
	unitValue: Math.round(minor),
});
