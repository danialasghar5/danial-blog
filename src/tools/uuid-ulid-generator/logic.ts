// UUID v4/v7 and ULID generation and inspection (TOOLS_ROADMAP.md §7.7 #35).
// Pure: randomness and the clock are injected. The widget passes
// crypto.getRandomValues and Date.now(); tests pass fixed bytes.
//
// Sources:
//   - RFC 9562 (https://www.rfc-editor.org/rfc/rfc9562): §4.1 variant, §4.2 version,
//     §5.1 v1, §5.4 v4, §5.6 v6, §5.7 v7, §5.9 Nil, §5.10 Max, §6.2 monotonicity,
//     Appendix A test vectors.
//   - ULID spec (https://github.com/ulid/spec): 48-bit ms time + 80-bit randomness,
//     Crockford base32 "0123456789ABCDEFGHJKMNPQRSTVWXYZ", max 7ZZZZZZZZZZZZZZZZZZZZZZZZZ.

export type RandomBytes = (length: number) => Uint8Array;

export const KINDS = ['v7', 'v4', 'ulid'] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_LABEL: Record<Kind, string> = { v7: 'UUID v7', v4: 'UUID v4', ulid: 'ULID' };
export const MAX_COUNT = 1000;
export const MAX_TIMESTAMP_MS = 2 ** 48 - 1; // 281474976710655, year 10889
export const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

const HEX = '0123456789abcdef';
const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => HEX[b >> 4] + HEX[b & 15]).join('');

/** 16 bytes → "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" (lowercase, RFC 9562 §4). */
export function formatUuid(bytes: Uint8Array): string {
	const h = hex(bytes);
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const toBigInt = (bytes: Uint8Array): bigint => bytes.reduce((acc, b) => (acc << 8n) | BigInt(b), 0n);
function fromBigInt(value: bigint, length: number): Uint8Array {
	const out = new Uint8Array(length);
	let v = value;
	for (let i = length - 1; i >= 0; i--) {
		out[i] = Number(v & 0xffn);
		v >>= 8n;
	}
	return out;
}

/** Set the version nibble (byte 6) and the RFC 9562 variant bits 10 (byte 8). */
function stamp(bytes: Uint8Array, version: number): Uint8Array {
	bytes[6] = (bytes[6] & 0x0f) | (version << 4);
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	return bytes;
}

/** UUIDv4 (RFC 9562 §5.4): 122 random bits, version 4, variant 10. */
export function uuidV4(random: RandomBytes): string {
	return formatUuid(stamp(random(16).slice(0, 16), 4));
}

/**
 * UUIDv7 bytes (RFC 9562 §5.7): 48-bit big-endian Unix ms, version 7, then 74 bits
 * that the caller supplies as `rand74` (rand_a: 12 bits, rand_b: 62 bits).
 */
export function uuidV7FromParts(ms: number, rand74: bigint): string {
	const value = (BigInt(ms) << 80n) | (7n << 76n) | ((rand74 >> 62n) << 64n) | (2n << 62n) | (rand74 & ((1n << 62n) - 1n));
	return formatUuid(fromBigInt(value, 16));
}

/** ULID from its parts: 48-bit ms and 80 random bits, as 26 Crockford base32 characters. */
export function ulidFromParts(ms: number, rand80: bigint): string {
	let value = (BigInt(ms) << 80n) | rand80;
	let out = '';
	for (let i = 0; i < 26; i++) {
		out = CROCKFORD[Number(value & 31n)] + out;
		value >>= 5n;
	}
	return out;
}

const randomBits = (random: RandomBytes, bits: number): bigint => toBigInt(random(10).slice(0, 10)) & ((1n << BigInt(bits)) - 1n);

/**
 * A generator that keeps IDs strictly increasing within one session.
 * Same (or earlier) millisecond as the previous ID: keep the previous timestamp and
 * increase the random field instead of drawing a new one.
 *   - v7: RFC 9562 §6.2 Method 2 ("Monotonic Random") adds "a random integer of any
 *     desired length larger than zero", and says an increment of 1 "SHOULD NOT be used by
 *     implementations that favor unguessability". The step here is random, 1 to 2^32.
 *   - ULID: the spec's monotonicity section adds 1 to the least significant bit.
 * If the field would overflow, the timestamp moves on 1 ms and the field is redrawn
 * (§6.2 allows moving the timestamp ahead). A clock that goes backwards therefore never
 * produces an out-of-order ID.
 */
export function createGenerator(kind: Kind, random: RandomBytes, randomUUID?: () => string): (nowMs: number) => string {
	// crypto.randomUUID() produces a v4 UUID from the same CSPRNG; used when the browser has it.
	if (kind === 'v4') return () => (randomUUID ? randomUUID() : uuidV4(random));
	const bits = kind === 'v7' ? 74 : 80;
	const limit = 1n << BigInt(bits);
	let lastMs = -1;
	let lastRand = 0n;
	return (nowMs: number) => {
		let ms = Math.floor(nowMs);
		if (!Number.isSafeInteger(ms) || ms < 0 || ms > MAX_TIMESTAMP_MS) throw new RangeError('Timestamp outside the 48-bit range');
		let rand: bigint;
		if (ms > lastMs) rand = randomBits(random, bits);
		else {
			ms = lastMs;
			const step = kind === 'v7' ? toBigInt(random(4).slice(0, 4)) + 1n : 1n;
			rand = lastRand + step;
			if (rand >= limit) {
				ms = lastMs + 1;
				rand = randomBits(random, bits);
			}
		}
		lastMs = ms;
		lastRand = rand;
		return kind === 'v7' ? uuidV7FromParts(ms, rand) : ulidFromParts(ms, rand);
	};
}

export type CountResult = { ok: true; value: number } | { ok: false; message: string };

/** Bulk count: a whole number from 1 to 1,000. */
export function parseCount(raw: string): CountResult {
	const text = raw.trim().replace(/,/g, '');
	if (text === '') return { ok: false, message: 'Enter how many to generate (1 to 1,000).' };
	if (!/^\d+$/.test(text)) return { ok: false, message: 'Count must be a whole number from 1 to 1,000.' };
	const n = Number(text);
	if (n < 1 || n > MAX_COUNT) return { ok: false, message: 'Count must be a whole number from 1 to 1,000.' };
	return { ok: true, value: n };
}

/** Generate `count` IDs, all from one generator so v7 and ULID batches sort in order. */
export function generateBatch(kind: Kind, count: number, nowMs: number, random: RandomBytes, upper = false, randomUUID?: () => string): string[] {
	const next = createGenerator(kind, random, randomUUID);
	const out: string[] = [];
	for (let i = 0; i < count; i++) {
		const id = next(nowMs);
		out.push(kind === 'ulid' ? id : upper ? id.toUpperCase() : id);
	}
	return out;
}

// ---- Inspection ------------------------------------------------------------------

export type Variant = 'ncs' | 'rfc9562' | 'microsoft' | 'future';
export const VARIANT_LABEL: Record<Variant, string> = {
	ncs: 'NCS (0xxx), reserved for backward compatibility',
	rfc9562: 'RFC 9562 (10xx)',
	microsoft: 'Microsoft (110x), reserved for backward compatibility',
	future: 'Reserved for future definition (111x)',
};

export const VERSION_LABEL: Record<number, string> = {
	1: 'Gregorian time-based',
	2: 'DCE Security',
	3: 'Name-based (MD5)',
	4: 'Random',
	5: 'Name-based (SHA-1)',
	6: 'Reordered Gregorian time-based',
	7: 'Unix Epoch time-based',
	8: 'Custom (vendor-specific layout)',
};

/** 100-ns intervals between 1582-10-15 (the Gregorian epoch of v1/v6) and 1970-01-01. */
export const GREGORIAN_OFFSET = 0x01b21dd213814000n;

export interface Field {
	label: string;
	value: string;
}

export type Inspection =
	| {
			ok: true;
			kind: 'uuid';
			canonical: string;
			version: number;
			variant: Variant;
			special: 'nil' | 'max' | null;
			/** Well-formed AND an RFC 9562 UUID with a defined version (or Nil/Max). */
			standard: boolean;
			summary: string;
			timestampMs: number | null;
			fields: Field[];
			notes: string[];
	  }
	| { ok: true; kind: 'ulid'; canonical: string; standard: true; summary: string; timestampMs: number; fields: Field[]; notes: string[] }
	| { ok: false; message: string };

/** ISO 8601 for whole ms plus extra sub-ms digits (v1/v6 have 100 ns precision). */
function isoFromNs100(units100ns: bigint): string {
	const ms = units100ns / 10_000n - (units100ns % 10_000n < 0n ? 1n : 0n);
	const extra = units100ns - ms * 10_000n; // 0..9999 → four more digits
	const base = new Date(Number(ms)).toISOString(); // ...sss Z
	return extra === 0n ? base : base.replace('Z', `${extra.toString().padStart(4, '0').replace(/0+$/, '')}Z`);
}

function isoFromMs(ms: number): string {
	return new Date(ms).toISOString();
}

const groupHex = (h: string): string => `0x${h}`;

/** Strip what people paste around a UUID: whitespace, quotes, braces, a urn:uuid: prefix. */
export function normalizeId(raw: string): string {
	let s = raw.trim().replace(/^["'`]+|["'`]+$/g, '').trim();
	s = s.replace(/^urn:uuid:/i, '');
	if (s.startsWith('{') && s.endsWith('}')) s = s.slice(1, -1);
	return s.trim();
}

export function inspectId(raw: string): Inspection {
	const s = normalizeId(raw);
	if (s === '') return { ok: false, message: 'Paste a UUID or a ULID to inspect it.' };
	if (s.length > 64) return { ok: false, message: 'Too long: a UUID is 36 characters and a ULID is 26.' };
	if (s.length === 26) return inspectUlid(s);
	return inspectUuid(s);
}

function inspectUuid(s: string): Inspection {
	const hyphenated = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
	const bare = /^[0-9a-f]{32}$/i.test(s);
	if (!hyphenated && !bare) {
		const bad = /[^0-9a-f-]/i.exec(s);
		if (bad) return { ok: false, message: `Not a UUID: "${bad[0]}" at position ${bad.index + 1} is not a hex digit. A ULID would be exactly 26 characters.` };
		const digits = s.replace(/-/g, '').length;
		if (digits !== 32) return { ok: false, message: `Not a UUID: it has ${digits} hex digits; a UUID has 32 (36 characters with hyphens in 8-4-4-4-12 groups).` };
		return { ok: false, message: 'Not a UUID: the hyphens must split the 32 hex digits into groups of 8-4-4-4-12.' };
	}
	const h = s.replace(/-/g, '').toLowerCase();
	const bytes = new Uint8Array(16);
	for (let i = 0; i < 16; i++) bytes[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
	const canonical = formatUuid(bytes);
	const value = toBigInt(bytes);
	const version = bytes[6] >> 4;
	const b8 = bytes[8];
	const variant: Variant = (b8 & 0x80) === 0 ? 'ncs' : (b8 & 0xc0) === 0x80 ? 'rfc9562' : (b8 & 0xe0) === 0xc0 ? 'microsoft' : 'future';
	const special = value === 0n ? 'nil' : value === (1n << 128n) - 1n ? 'max' : null;
	const fields: Field[] = [];
	const notes: string[] = [];
	let timestampMs: number | null = null;
	let summary: string;
	let standard: boolean;

	if (special === 'nil') {
		summary = 'Nil UUID (RFC 9562 §5.9): all 128 bits are zero.';
		standard = true;
	} else if (special === 'max') {
		summary = 'Max UUID (RFC 9562 §5.10): all 128 bits are one.';
		standard = true;
	} else if (variant !== 'rfc9562') {
		summary = `Well-formed, but not an RFC 9562 UUID: the variant bits say ${VARIANT_LABEL[variant]}.`;
		standard = false;
		notes.push('The version nibble only has a meaning in the RFC 9562 variant, so it is not interpreted here.');
	} else if (!VERSION_LABEL[version]) {
		summary = `Well-formed, but version ${version} is not defined by RFC 9562 (versions 1 to 8 are).`;
		standard = false;
	} else {
		summary = `UUID version ${version} (${VERSION_LABEL[version]}), RFC 9562 variant.`;
		standard = true;
	}

	fields.push({ label: 'Canonical form', value: canonical });
	if (!special) {
		fields.push({ label: 'Version', value: variant === 'rfc9562' ? `${version}${VERSION_LABEL[version] ? ` (${VERSION_LABEL[version]})` : ' (not defined)'}` : `${version} (not meaningful for this variant)` });
		fields.push({ label: 'Variant', value: VARIANT_LABEL[variant] });
	}

	if (standard && !special) {
		if (version === 7) {
			const ms = Number(value >> 80n);
			timestampMs = ms;
			fields.push({ label: 'Timestamp (unix_ts_ms)', value: `${isoFromMs(ms)} (${ms} ms)` });
			fields.push({ label: 'rand_a (12 bits)', value: groupHex(h.slice(13, 16)) });
			fields.push({ label: 'rand_b (62 bits)', value: groupHex(((value & ((1n << 62n) - 1n)).toString(16)).padStart(16, '0')) });
		} else if (version === 1 || version === 6) {
			const timeLow = BigInt('0x' + h.slice(0, 8));
			const timeMid = BigInt('0x' + h.slice(8, 12));
			const timeHi = BigInt('0x' + h.slice(13, 16));
			// v1 stores time_low first; v6 stores the 60-bit timestamp most significant bits first.
			const ts = version === 1 ? (timeHi << 48n) | (timeMid << 32n) | timeLow : (BigInt('0x' + h.slice(0, 12)) << 12n) | timeHi;
			const since1970 = ts - GREGORIAN_OFFSET;
			timestampMs = Number(since1970 / 10_000n - (since1970 % 10_000n < 0n ? 1n : 0n));
			fields.push({ label: 'Timestamp (60-bit, 100 ns since 1582-10-15)', value: `${isoFromNs100(since1970)} (0x${ts.toString(16).toUpperCase()})` });
			const clockSeq = ((bytes[8] & 0x3f) << 8) | bytes[9];
			fields.push({ label: 'Clock sequence (14 bits)', value: `0x${clockSeq.toString(16).toUpperCase().padStart(4, '0')}` });
			const node = h.slice(20);
			const multicast = (bytes[10] & 0x01) === 1;
			fields.push({ label: 'Node (48 bits)', value: `${node.match(/../g)?.join(':') ?? node}${multicast ? ' (multicast bit set: random, not a MAC address)' : ' (may be a MAC address)'}` });
		} else if (version === 4) {
			notes.push('122 random bits: no timestamp or other information is encoded.');
		} else if (version === 3 || version === 5) {
			notes.push(`A ${version === 3 ? 'MD5' : 'SHA-1'} hash of a namespace and a name. The name cannot be recovered from the UUID.`);
		} else if (version === 2) {
			notes.push('DCE Security UUIDs replace part of the timestamp with a local identifier, so no reliable time can be read from them.');
		} else if (version === 8) {
			notes.push('Version 8 leaves the layout to the implementation, so only the version and variant bits are defined.');
		}
	}
	if (timestampMs === null && standard && !special) fields.push({ label: 'Timestamp', value: 'None (this version carries no time)' });
	fields.push({ label: 'Same 128 bits as a ULID', value: ulidFromParts(Number(value >> 80n), value & ((1n << 80n) - 1n)) });
	return { ok: true, kind: 'uuid', canonical, version, variant, special, standard, summary, timestampMs, fields, notes };
}

function inspectUlid(raw: string): Inspection {
	const s = raw.toUpperCase();
	const bad = /[^0-9A-HJKMNP-TV-Z]/.exec(s);
	if (bad) {
		const excluded = /[ILOU]/.test(bad[0]);
		return {
			ok: false,
			message: excluded
				? `Not a ULID: "${raw[bad.index]}" at position ${bad.index + 1}. Crockford base32 never uses I, L, O or U.`
				: `Not a ULID: "${raw[bad.index]}" at position ${bad.index + 1} is not a Crockford base32 character (0-9, A-Z without I, L, O, U).`,
		};
	}
	if (s[0] > '7') return { ok: false, message: `Not a ULID: it starts with "${s[0]}", which overflows 128 bits. The largest ULID is 7ZZZZZZZZZZZZZZZZZZZZZZZZZ.` };
	let value = 0n;
	for (const ch of s) value = (value << 5n) | BigInt(CROCKFORD.indexOf(ch));
	const ms = Number(value >> 80n);
	const rand = value & ((1n << 80n) - 1n);
	const uuid = formatUuid(fromBigInt(value, 16));
	const fields: Field[] = [
		{ label: 'Canonical form', value: s },
		{ label: 'Timestamp (48-bit ms)', value: `${isoFromMs(ms)} (${ms} ms)` },
		{ label: 'Randomness (80 bits)', value: groupHex(rand.toString(16).padStart(20, '0')) },
		{ label: 'Same 128 bits as a UUID', value: uuid },
	];
	const notes = ['A ULID sets no version or variant bits, so its UUID form is not a valid UUIDv7, even though both start with a millisecond timestamp.'];
	return { ok: true, kind: 'ulid', canonical: s, standard: true, summary: 'ULID: 48-bit millisecond timestamp and 80 random bits.', timestampMs: ms, fields, notes };
}
