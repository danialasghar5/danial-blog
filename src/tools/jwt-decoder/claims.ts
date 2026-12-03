// Claim table and time checks (RFC 7519 §4.1). Pure: the current time and the time zone are
// passed in, never read from the environment.
//
// Rules, as RFC 7519 states them and the Ruby jwt gem applies them with a leeway:
//   exp: the token is expired when now >= exp + leeway        (§4.1.4: "on or after")
//   nbf: the token is not yet valid when now < nbf - leeway    (§4.1.5: "before")
//   iat: informational; a value in the future points to clock skew.

import { formatDateTime } from '../_shared/format.ts';
import type { JsonObject } from './decode.ts';

export const TIME_CLAIMS = ['exp', 'nbf', 'iat'] as const;

const LABELS: Record<string, string> = {
	iss: 'Issuer',
	sub: 'Subject',
	aud: 'Audience',
	exp: 'Expires',
	nbf: 'Not before',
	iat: 'Issued at',
	jti: 'Token ID',
	scp: 'Scope (Devise-JWT)',
	typ: 'Type',
	azp: 'Authorized party',
	scope: 'Scope',
	email: 'Email',
	name: 'Name',
	roles: 'Roles',
};

/** Largest date JavaScript can represent: ±8.64e15 ms (ECMAScript §21.4.1.1). */
const MAX_SECONDS = 8.64e12;

export interface ClaimRow {
	name: string;
	label: string | null;
	/** The value as JSON text. */
	value: string;
	/** For exp/nbf/iat: the time in UTC and in the given zone, plus how far from now. */
	time: { utc: string; local: string; relative: string } | null;
	note: string | null;
}

/** "3 days 4 hours", "59 minutes", "12 seconds": the two largest units. */
export function formatSpan(seconds: number): string {
	let rest = Math.round(Math.abs(seconds));
	if (rest < 1) return 'less than a second';
	const units: [string, number][] = [
		['year', 31_536_000],
		['day', 86_400],
		['hour', 3_600],
		['minute', 60],
		['second', 1],
	];
	const parts: string[] = [];
	for (const [name, size] of units) {
		const n = Math.floor(rest / size);
		if (n > 0) {
			parts.push(`${n} ${name}${n === 1 ? '' : 's'}`);
			rest -= n * size;
		} else if (parts.length) break;
		if (parts.length === 2) break;
	}
	return parts.join(' ');
}

const relativeTo = (seconds: number, nowSeconds: number): string => {
	const diff = seconds - nowSeconds;
	if (Math.abs(diff) < 1) return 'now';
	return diff > 0 ? `in ${formatSpan(diff)}` : `${formatSpan(diff)} ago`;
};

export const utcText = (date: Date): string => `${date.toISOString().slice(0, 19).replace('T', ' ')} UTC`;

const isNumericDate = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function timeNote(name: string, value: unknown): string | null {
	if (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim())) return `"${name}" is a string. RFC 7519 requires a number (NumericDate); many libraries reject or ignore a quoted one.`;
	if (!isNumericDate(value)) return `"${name}" must be a number of seconds since 1970 (a NumericDate). This value is not, so libraries reject the token or ignore the claim.`;
	if (Math.abs(value) > MAX_SECONDS) return `"${name}" is too large to be a date.`;
	if (Math.abs(value) >= 1e11) return `"${name}" looks like milliseconds. NumericDate is in seconds, so this date is thousands of years away; divide by 1,000.`;
	return null;
}

export function claimRows(payload: JsonObject, nowMs: number, timeZone: string): ClaimRow[] {
	const nowSeconds = nowMs / 1000;
	return Object.keys(payload).map((name) => {
		const v = payload[name];
		let value: string;
		try {
			value = JSON.stringify(v) ?? String(v);
		} catch {
			value = String(v);
		}
		const row: ClaimRow = { name, label: LABELS[name] ?? null, value, time: null, note: null };
		if ((TIME_CLAIMS as readonly string[]).includes(name)) {
			row.note = timeNote(name, v);
			if (isNumericDate(v) && Math.abs(v) <= MAX_SECONDS) {
				const date = new Date(v * 1000);
				row.time = { utc: utcText(date), local: `${formatDateTime(date, timeZone)} (${timeZone})`, relative: relativeTo(v, nowSeconds) };
			}
		}
		if (name === 'aud' && !(typeof v === 'string' || (Array.isArray(v) && v.every((x) => typeof x === 'string')))) {
			row.note = '"aud" should be a string or an array of strings.';
		}
		return row;
	});
}

export type TimeState = 'valid' | 'expired' | 'not-yet-valid' | 'no-expiry' | 'bad-claim';

export interface TimeCheck {
	state: TimeState;
	/** One sentence for the verdict, e.g. "Expired 3 days ago (exp 2026-11-29 10:00:00 UTC)." */
	summary: string;
	warnings: string[];
	/** exp − iat in seconds, when both are numbers. */
	lifetime: number | null;
}

export function checkTimes(payload: JsonObject, nowMs: number, leewaySeconds = 0): TimeCheck {
	const now = nowMs / 1000;
	const { exp, nbf, iat } = payload as { exp?: unknown; nbf?: unknown; iat?: unknown };
	const warnings: string[] = [];
	const bad: string[] = [];
	for (const [name, v] of [['exp', exp], ['nbf', nbf], ['iat', iat]] as const) {
		if (v === undefined) continue;
		const note = timeNote(name, v);
		if (note && !isNumericDate(v)) bad.push(name);
		if (note) warnings.push(note);
	}
	const usable = (v: unknown): v is number => isNumericDate(v) && Math.abs(v) <= MAX_SECONDS;
	const lifetime = usable(exp) && usable(iat) ? exp - iat : null;
	if (usable(iat) && iat > now + leewaySeconds) warnings.push(`"iat" is ${formatSpan(iat - now)} in the future. The issuing server's clock is probably ahead of yours.`);
	if (lifetime !== null && lifetime <= 0) warnings.push('"exp" is not after "iat", so this token was never valid.');
	const leeway = leewaySeconds > 0 ? ` with ${formatSpan(leewaySeconds)} of leeway` : '';

	if (bad.length) return { state: 'bad-claim', summary: `The ${bad.join(' and ')} claim is not a number, so the time cannot be checked.`, warnings, lifetime };
	if (usable(nbf) && now < nbf - leewaySeconds) {
		return { state: 'not-yet-valid', summary: `Not valid yet: usable ${relativeTo(nbf, now)} (nbf ${utcText(new Date(nbf * 1000))})${leeway}.`, warnings, lifetime };
	}
	if (usable(exp)) {
		if (now >= exp + leewaySeconds) return { state: 'expired', summary: `Expired ${formatSpan(now - exp)} ago (exp ${utcText(new Date(exp * 1000))})${leeway}.`, warnings, lifetime };
		const graceOnly = now >= exp;
		return {
			state: 'valid',
			summary: graceOnly
				? `Within the leeway: exp passed ${formatSpan(now - exp)} ago, but ${formatSpan(leewaySeconds)} of leeway still accepts it.`
				: `Not expired: expires ${relativeTo(exp, now)} (exp ${utcText(new Date(exp * 1000))}).`,
			warnings,
			lifetime,
		};
	}
	warnings.push('There is no "exp" claim, so this token never expires on its own. Anyone who obtains it can use it until the signing secret changes or it is revoked.');
	return { state: 'no-expiry', summary: 'No expiry: the token has no "exp" claim.', warnings, lifetime };
}
