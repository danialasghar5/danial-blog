// Unix timestamp converter (TOOLS_ROADMAP.md §7.7 #34). Pure functions: the clock
// (`now`) and the time zone are always passed in; nothing here reads them itself.
//
// Every instant is held as a BigInt count of nanoseconds since 1970-01-01T00:00:00Z,
// so microsecond and nanosecond inputs keep every digit. Number (a float) is used
// only for the millisecond part handed to Date and Intl.
//
// Range: ECMAScript time values are limited to ±8.64e15 ms around the epoch
// (ECMA-262 "Time Values and Time Range"), 20 April 271821 BC to 13 September 275760.
// Anything outside that is rejected with a message, never shown as "Invalid Date".

export const UNITS = ['s', 'ms', 'us', 'ns'] as const;
export type Unit = (typeof UNITS)[number];
export const UNIT_MODES = ['auto', 's', 'ms', 'us', 'ns'] as const;
export type UnitMode = (typeof UNIT_MODES)[number];

export const UNIT_LABEL: Record<Unit, string> = { s: 'seconds', ms: 'milliseconds', us: 'microseconds', ns: 'nanoseconds' };
const NS_PER: Record<Unit, bigint> = { s: 1_000_000_000n, ms: 1_000_000n, us: 1_000n, ns: 1n };
const FRACTION_DIGITS: Record<Unit, number> = { s: 9, ms: 6, us: 3, ns: 0 };

export const MAX_MS = 8_640_000_000_000_000;
export const MAX_NS = 8_640_000_000_000_000_000_000n;
export const MAX_INPUT_LENGTH = 64;
const NS_PER_MS = 1_000_000n;
const NS_PER_S = 1_000_000_000n;

export const RANGE_MESSAGE =
	'That is outside the range a JavaScript date can hold: ±8,640,000,000,000,000 ms (±8.64e15) around 1970, which is 20 April 271821 BC to 13 September 275760.';

/**
 * Unit from the number of digits in the integer part (leading zeros ignored).
 * Present-day values have 10 (s), 13 (ms), 16 (µs) and 19 (ns) digits; the bands
 * are wide so dates far from today still land in the right unit:
 * 1–11 digits → seconds (up to year 5138), 12–14 → ms, 15–17 → µs, 18+ → ns.
 */
export function detectUnit(digits: number): Unit {
	if (digits <= 11) return 's';
	if (digits <= 14) return 'ms';
	if (digits <= 17) return 'us';
	return 'ns';
}

export type Parsed =
	| { ok: true; kind: 'now' }
	| { ok: true; kind: 'epoch'; ns: bigint; unit: Unit; detected: boolean; digits: number; warnings: string[] }
	| { ok: true; kind: 'iso'; ns: bigint; hasOffset: boolean; warnings: string[] }
	| { ok: false; message: string };

/** Parse what the user typed: "now", an epoch number, or an ISO 8601 date-time. */
export function parseInput(raw: string, unitMode: UnitMode, timeZone: string): Parsed {
	const text = raw.trim();
	if (text === '') return { ok: false, message: 'Enter a Unix timestamp, an ISO 8601 date, or "now".' };
	if (text.length > MAX_INPUT_LENGTH) return { ok: false, message: `That is ${text.length} characters; a timestamp or date is at most ${MAX_INPUT_LENGTH}.` };
	if (/^now$/i.test(text)) return { ok: true, kind: 'now' };
	if (/^[+-]?[\d_,]+(\.\d+)?$/.test(text)) return parseEpoch(text, unitMode);
	if (/^[+-]?\d+(\.\d+)?e[+-]?\d+$/i.test(text)) return { ok: false, message: 'Write the number in plain digits, without an exponent (1700000000, not 1.7e9).' };
	if (/^[+-]?\d{4,6}-/.test(text)) return parseIso(text, timeZone);
	return { ok: false, message: 'Not a timestamp or date. Enter digits (seconds, ms, µs or ns since 1970), an ISO 8601 date such as 2026-03-08T07:00:00Z, or "now".' };
}

function parseEpoch(text: string, unitMode: UnitMode): Parsed {
	// Digit-group separators: Ruby/JS underscores and thousands commas, only between digits.
	const clean = text.replace(/(?<=\d)[_,](?=\d)/g, '');
	const m = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(clean);
	if (!m) return { ok: false, message: 'Use digits only, with an optional sign and decimal point.' };
	const [, sign, intRaw, fracRaw = ''] = m;
	const intPart = intRaw.replace(/^0+(?=\d)/, '');
	const digits = intPart === '0' ? 1 : intPart.length;
	const detected = unitMode === 'auto';
	const unit: Unit = detected ? detectUnit(digits) : unitMode;
	const warnings: string[] = [];
	const allowed = FRACTION_DIGITS[unit];
	let frac = fracRaw;
	if (frac.length > allowed) {
		frac = frac.slice(0, allowed);
		warnings.push(allowed === 0 ? 'Nanoseconds are the smallest unit, so the decimal part was dropped.' : 'Digits past nanosecond precision were dropped.');
	}
	const fracNs = frac === '' ? 0n : BigInt(frac.padEnd(allowed, '0'));
	let ns = BigInt(intPart) * NS_PER[unit] + fracNs;
	if (sign === '-') ns = -ns;
	if (ns > MAX_NS || ns < -MAX_NS) {
		const hint = detected ? ` Read as ${UNIT_LABEL[unit]} (${digits} digits); if that is wrong, pick the unit.` : '';
		return { ok: false, message: RANGE_MESSAGE + hint };
	}
	return { ok: true, kind: 'epoch', ns, unit, detected, digits, warnings };
}

const ISO_RE =
	/^([+-]\d{6}|\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?)?$/i;

function daysInMonth(year: number, month: number): number {
	const d = new Date(0);
	d.setUTCFullYear(year, month, 0);
	return d.getUTCDate();
}

/** The Gregorian calendar repeats exactly every 400 years (146,097 days). */
const CYCLE_MS = 146_097 * 86_400_000;

/**
 * Milliseconds for a wall-clock reading taken as if it were UTC. A wall time just
 * past either end of the Date range (the zone offset can push it there) is computed
 * 400 years inward and shifted back, so the result is still exact.
 */
function wallToMs(year: number, month: number, day: number, hour: number, minute: number, second: number): number {
	const shift = year < -271_000 ? 1 : year > 275_000 ? -1 : 0;
	const d = new Date(0);
	d.setUTCFullYear(year + shift * 400, month - 1, day);
	d.setUTCHours(hour, minute, second, 0);
	return d.getTime() - shift * CYCLE_MS;
}

function parseIso(text: string, timeZone: string): Parsed {
	const m = ISO_RE.exec(text);
	if (!m) return { ok: false, message: 'Not a valid ISO 8601 date. Expected YYYY-MM-DD, optionally followed by Thh:mm[:ss[.fraction]] and Z or an offset such as +05:30.' };
	const [, y, mo, d, h = '00', mi = '00', s = '00', fracRaw = '', off] = m;
	if (y === '-000000') return { ok: false, message: 'Year -000000 is not allowed; write year zero as 0000.' };
	const year = Number(y);
	const month = Number(mo);
	const day = Number(d);
	const hour = Number(h);
	const minute = Number(mi);
	const second = Number(s);
	if (month < 1 || month > 12) return { ok: false, message: `Month ${mo} does not exist; use 01 to 12.` };
	const dim = daysInMonth(year, month);
	if (day < 1 || day > dim) return { ok: false, message: `Day ${d} does not exist in that month, which has ${dim} days.` };
	if (hour > 23) return { ok: false, message: 'Hours run from 00 to 23. For midnight at the end of a day, use 00:00 on the next day.' };
	if (minute > 59) return { ok: false, message: 'Minutes run from 00 to 59.' };
	if (second === 60) return { ok: false, message: 'Second 60 (a leap second) has no Unix timestamp: Unix time counts every day as 86,400 seconds. Use :59 or the next minute.' };
	if (second > 59) return { ok: false, message: 'Seconds run from 00 to 59.' };
	const warnings: string[] = [];
	let frac = fracRaw;
	if (frac.length > 9) {
		frac = frac.slice(0, 9);
		warnings.push('Digits past nanosecond precision were dropped.');
	}
	const fracNs = frac === '' ? 0n : BigInt(frac.padEnd(9, '0'));
	const wall = wallToMs(year, month, day, hour, minute, second);
	if (!Number.isFinite(wall)) return { ok: false, message: RANGE_MESSAGE };

	let instantMs: number;
	let hasOffset = false;
	if (off !== undefined) {
		hasOffset = true;
		if (/^z$/i.test(off)) instantMs = wall;
		else {
			const om = /^([+-])(\d{2}):?(\d{2})?$/.exec(off);
			const oh = Number(om?.[2] ?? 0);
			const omin = Number(om?.[3] ?? 0);
			if (!om || oh > 23 || omin > 59) return { ok: false, message: 'The offset must be Z or ±hh:mm, with hours 00–23 and minutes 00–59.' };
			const offsetMs = (om[1] === '-' ? -1 : 1) * (oh * 60 + omin) * 60_000;
			instantMs = wall - offsetMs;
		}
	} else {
		const found = instantsForWall(wall, timeZone);
		if (found.length === 0) {
			return { ok: false, message: `${text} does not exist in ${timeZone}: the clocks skipped that hour (daylight saving). Add an offset or pick another time.` };
		}
		instantMs = found[0];
		warnings.push(`No offset given, so this was read as wall-clock time in ${timeZone}. Add Z for UTC (Rails stores timestamp columns in UTC).`);
		if (found.length > 1) warnings.push(`That time happens twice in ${timeZone} (clocks go back); the first occurrence is shown.`);
	}
	const ns = BigInt(instantMs) * NS_PER_MS + fracNs;
	if (ns > MAX_NS || ns < -MAX_NS) return { ok: false, message: RANGE_MESSAGE };
	return { ok: true, kind: 'iso', ns, hasOffset, warnings };
}

// ---- Time zone arithmetic (Intl only) ------------------------------------------

const wallFormatters = new Map<string, Intl.DateTimeFormat>();
function wallFormatter(timeZone: string): Intl.DateTimeFormat {
	let f = wallFormatters.get(timeZone);
	if (!f) {
		f = new Intl.DateTimeFormat('en-US', {
			timeZone,
			hourCycle: 'h23',
			era: 'short',
			year: 'numeric',
			month: 'numeric',
			day: 'numeric',
			hour: 'numeric',
			minute: 'numeric',
			second: 'numeric',
		});
		wallFormatters.set(timeZone, f);
	}
	return f;
}

export interface Wall {
	year: number; // astronomical: 0 = 1 BC, -1 = 2 BC
	month: number;
	day: number;
	hour: number;
	minute: number;
	second: number;
}

/** Wall-clock reading of an instant (ms, floored to the second) in a zone. */
export function wallAt(ms: number, timeZone: string): Wall {
	const parts = wallFormatter(timeZone).formatToParts(new Date(Math.floor(ms / 1000) * 1000));
	const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
	const era = get('era');
	const y = Number(get('year'));
	return {
		year: /^B/i.test(era) ? 1 - y : y,
		month: Number(get('month')),
		day: Number(get('day')),
		hour: Number(get('hour')),
		minute: Number(get('minute')),
		second: Number(get('second')),
	};
}

/** UTC offset of a zone at an instant, in whole seconds (east of UTC is positive). */
export function offsetSecondsAt(ms: number, timeZone: string): number {
	const floored = Math.floor(ms / 1000) * 1000;
	const w = wallAt(floored, timeZone);
	return (wallToMs(w.year, w.month, w.day, w.hour, w.minute, w.second) - floored) / 1000;
}

/** Every instant whose wall-clock reading in `timeZone` equals `wall` (UTC-based ms), sorted. */
export function instantsForWall(wall: number, timeZone: string): number[] {
	const DAY = 86_400_000;
	const probes = [wall - DAY, wall, wall + DAY].filter((x) => Math.abs(x) <= MAX_MS);
	const offsets = new Set(probes.map((p) => offsetSecondsAt(p, timeZone)));
	const found: number[] = [];
	for (const off of offsets) {
		const candidate = wall - off * 1000;
		if (Math.abs(candidate) <= MAX_MS && offsetSecondsAt(candidate, timeZone) === off) found.push(candidate);
	}
	return [...new Set(found)].sort((a, b) => a - b);
}

// ---- Formatting ----------------------------------------------------------------

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

/** Floor division and non-negative remainder for BigInt. */
export function floorDivMod(a: bigint, b: bigint): [bigint, bigint] {
	let q = a / b;
	let r = a % b;
	if (r < 0n) {
		q -= 1n;
		r += b;
	}
	return [q, r];
}

/** Exact decimal of ns / divisor: 1700000000123000000n, 1e9 → "1700000000.123". */
export function formatScaled(ns: bigint, divisor: bigint): string {
	const neg = ns < 0n;
	const abs = neg ? -ns : ns;
	const whole = abs / divisor;
	const rest = abs % divisor;
	const width = divisor.toString().length - 1;
	const frac = rest === 0n ? '' : '.' + rest.toString().padStart(width, '0').replace(/0+$/, '');
	return `${neg ? '-' : ''}${whole}${frac}`;
}

/** ISO 8601 year: 4 digits for 0000–9999, otherwise the expanded ±YYYYYY form. */
export function isoYear(year: number): string {
	if (year >= 0 && year <= 9999) return pad(year, 4);
	return `${year < 0 ? '-' : '+'}${pad(Math.abs(year), 6)}`;
}

/** Fraction digits to show: 0 when whole seconds, else the shortest of 3, 6 or 9 that is exact. */
export function fractionDigits(subNs: bigint): 0 | 3 | 6 | 9 {
	if (subNs === 0n) return 0;
	if (subNs % 1_000_000n === 0n) return 3;
	if (subNs % 1_000n === 0n) return 6;
	return 9;
}

function fraction(subNs: bigint, digits: number): string {
	return digits === 0 ? '' : '.' + subNs.toString().padStart(9, '0').slice(0, digits);
}

/** "+05:30", "-04:56:02" (historic local mean time), or "Z" when asked for UTC. */
export function formatOffset(seconds: number, separator = ':'): string {
	const sign = seconds < 0 ? '-' : '+';
	const abs = Math.abs(seconds);
	const h = Math.floor(abs / 3600);
	const m = Math.floor((abs % 3600) / 60);
	const s = abs % 60;
	return `${sign}${pad(h)}${separator}${pad(m)}${s ? `${separator}${pad(s)}` : ''}`;
}

function weekdayOf(w: Wall): string {
	return DAYS[new Date(wallToMs(w.year, w.month, w.day, 0, 0, 0)).getUTCDay()];
}

const RELATIVE_UNITS: [string, number][] = [
	['year', 31_556_952_000], // 365.2425 days
	['month', 2_629_746_000], // a twelfth of that
	['week', 604_800_000],
	['day', 86_400_000],
	['hour', 3_600_000],
	['minute', 60_000],
	['second', 1_000],
];

/** "3 days ago", "in 2 hours", "now" (under a second). Whole units, rounded down. */
export function relativeTime(ns: bigint, now: Date): string {
	const diffMs = Number(ns / NS_PER_MS) - now.getTime();
	const abs = Math.abs(diffMs);
	if (abs < 1000) return 'now';
	for (const [unit, size] of RELATIVE_UNITS) {
		if (abs >= size) {
			const n = Math.floor(abs / size);
			const words = `${n.toLocaleString('en-US')} ${unit}${n === 1 ? '' : 's'}`;
			return diffMs < 0 ? `${words} ago` : `in ${words}`;
		}
	}
	return 'now';
}

const localFormatters = new Map<string, Intl.DateTimeFormat>();
function localFormatter(timeZone: string, withEra: boolean): Intl.DateTimeFormat {
	const key = `${timeZone}|${withEra}`;
	let f = localFormatters.get(key);
	if (!f) {
		f = new Intl.DateTimeFormat('en-GB', {
			timeZone,
			weekday: 'long',
			day: 'numeric',
			month: 'long',
			year: 'numeric',
			...(withEra ? { era: 'short' as const } : {}),
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit',
			hourCycle: 'h23',
			timeZoneName: 'short',
		});
		localFormatters.set(key, f);
	}
	return f;
}

export interface Converted {
	/** Exact value in each unit, as decimal text. */
	epoch: Record<Unit, string>;
	isoUtc: string;
	isoZone: string;
	/** RFC 2822 date-time in the chosen zone; null outside years 1900–9999 (RFC 2822 §3.3 needs 4-digit years ≥ 1900). */
	rfc2822: string | null;
	/** HTTP-date (IMF-fixdate, RFC 9110 §5.6.7); null outside years 0000–9999. */
	httpDate: string | null;
	local: string;
	offset: string;
	relative: string;
	/** Fraction digits used by the ISO forms (0, 3, 6 or 9). */
	digits: 0 | 3 | 6 | 9;
}

/** Every output for one instant, in one zone, relative to an injected `now`. */
export function convert(ns: bigint, timeZone: string, now: Date): Converted {
	const [sec, sub] = floorDivMod(ns, NS_PER_S);
	const wholeMs = Number(sec) * 1000;
	const digits = fractionDigits(sub);
	const frac = fraction(sub, digits);

	const utc = new Date(wholeMs);
	const utcWall: Wall = {
		year: utc.getUTCFullYear(),
		month: utc.getUTCMonth() + 1,
		day: utc.getUTCDate(),
		hour: utc.getUTCHours(),
		minute: utc.getUTCMinutes(),
		second: utc.getUTCSeconds(),
	};
	const time = (w: Wall) => `${pad(w.hour)}:${pad(w.minute)}:${pad(w.second)}`;
	const date = (w: Wall) => `${isoYear(w.year)}-${pad(w.month)}-${pad(w.day)}`;
	const isoUtc = `${date(utcWall)}T${time(utcWall)}${frac}Z`;

	const zw = wallAt(wholeMs, timeZone);
	const off = offsetSecondsAt(wholeMs, timeZone);
	const offset = formatOffset(off);
	const isoZone = `${date(zw)}T${time(zw)}${frac}${timeZone === 'UTC' ? 'Z' : offset}`;

	const rfc2822 =
		zw.year >= 1900 && zw.year <= 9999 && off % 60 === 0
			? `${weekdayOf(zw)}, ${pad(zw.day)} ${MONTHS[zw.month - 1]} ${zw.year} ${time(zw)} ${formatOffset(off, '')}`
			: null;
	const httpDate =
		utcWall.year >= 0 && utcWall.year <= 9999
			? `${weekdayOf(utcWall)}, ${pad(utcWall.day)} ${MONTHS[utcWall.month - 1]} ${pad(utcWall.year, 4)} ${time(utcWall)} GMT`
			: null;

	const local = localFormatter(timeZone, zw.year < 1).format(utc);

	return {
		epoch: {
			s: formatScaled(ns, NS_PER_S),
			ms: formatScaled(ns, NS_PER_MS),
			us: formatScaled(ns, 1_000n),
			ns: ns.toString(),
		},
		isoUtc,
		isoZone,
		rfc2822,
		httpDate,
		local,
		offset,
		relative: relativeTime(ns, now),
		digits,
	};
}

/** Nanoseconds for a Date (the live clock). */
export const nsFromDate = (d: Date): bigint => BigInt(d.getTime()) * NS_PER_MS;

// ---- Ruby ----------------------------------------------------------------------

/**
 * Arguments for Time.at that reproduce the instant exactly. Ruby's Time.at takes
 * (seconds, subsec, unit) with unit :millisecond, :usec/:microsecond or :nsec/:nanosecond
 * (https://docs.ruby-lang.org/en/master/Time.html#method-c-at). Seconds are floored
 * so the sub-second part is never negative.
 */
export function rubyAtArgs(ns: bigint): string {
	const [sec, sub] = floorDivMod(ns, NS_PER_S);
	if (sub === 0n) return `${sec}`;
	if (sub % 1_000_000n === 0n) return `${sec}, ${sub / 1_000_000n}, :millisecond`;
	if (sub % 1_000n === 0n) return `${sec}, ${sub / 1_000n}, :usec`;
	return `${sec}, ${sub}, :nsec`;
}

const rubyString = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * Ruby and Rails snippets for one instant. Every call here was run on Ruby 3.4 with
 * ActiveSupport 8.1 to check the commented results:
 *   - Time.at(...).utc, #to_i, #nsec: core Time.
 *   - #iso8601(n) and #httpdate need `require "time"` (Rails loads it).
 *   - Time.at(..., in:) accepts "+HH:MM", "UTC", a military letter or integer seconds,
 *     not a zone name: Time.at(0, in: "America/New_York") raises ArgumentError.
 *   - ActiveSupport::TimeZone#at(*args) calls Time.at(*args).utc.in_time_zone(self)
 *     (activesupport/lib/active_support/values/time_zone.rb, 6.1 to 8.1), and
 *     ActiveSupport::TimeZone[] accepts IANA identifiers via TZInfo.
 */
export function rubySnippet(ns: bigint, timeZone: string, c: Converted): string {
	const args = rubyAtArgs(ns);
	const [, sub] = floorDivMod(ns, NS_PER_S);
	const iso = c.digits ? `iso8601(${c.digits})` : 'iso8601';
	const ms = formatScaled(ns, NS_PER_MS);
	const [msFloor] = floorDivMod(ns, NS_PER_MS);
	const [secFloor] = floorDivMod(ns, NS_PER_S);
	const offSeconds = offsetSecondsAt(Number(secFloor) * 1000, timeZone);
	const inArg = offSeconds % 60 === 0 ? rubyString(c.offset) : String(offSeconds);
	// Ruby's ISO output has no expanded-year form, so results are only printed for 0000–9999.
	const plainYears = /^\d{4}-/.test(c.isoUtc) && /^\d{4}-/.test(c.isoZone);
	const res = (value: string) => (plainYears ? `  # => ${value}` : '');

	const lines = [
		'require "time" # Time#iso8601 and #httpdate; Rails loads it already',
		'',
		`t = Time.at(${args}).utc`,
		`t.${iso}${res(rubyString(c.isoUtc))}`,
		`t.to_i${res(secFloor.toString())}`,
		`(t.to_r * 1000).floor${res(msFloor.toString() + (ms.includes('.') ? ' (milliseconds, rounded down)' : ' (milliseconds)'))}`,
	];
	if (sub !== 0n) lines.push(`t.nsec${res(sub.toString())}`);
	if (c.httpDate && plainYears) lines.push(`t.httpdate${res(rubyString(c.httpDate))}`);
	lines.push(
		'',
		'# Core Ruby: in: takes a fixed offset, not a zone name',
		`Time.at(${args}, in: ${inArg})`,
		'',
		'# Rails (ActiveSupport): zone-aware, follows daylight saving',
		`Time.zone.at(${args}) # in config.time_zone`,
		// Ruby drops the seconds of a historic offset such as -04:56:02, so no result is printed for one.
		`ActiveSupport::TimeZone[${rubyString(timeZone)}].at(${args}).${iso}${offSeconds % 60 === 0 ? res(rubyString(c.isoZone)) : ''}`,
	);
	return lines.join('\n');
}
