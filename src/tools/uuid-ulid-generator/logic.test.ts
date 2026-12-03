import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import {
	CROCKFORD,
	GREGORIAN_OFFSET,
	MAX_TIMESTAMP_MS,
	createGenerator,
	formatUuid,
	generateBatch,
	inspectId,
	normalizeId,
	parseCount,
	ulidFromParts,
	uuidV4,
	uuidV7FromParts,
	type Inspection,
} from './logic.ts';

// The same CSPRNG the widget uses (crypto.getRandomValues), never Math.random.
const csprng = (n: number): Uint8Array => webcrypto.getRandomValues(new Uint8Array(n));
const fixed = (byte: number) => (n: number) => new Uint8Array(n).fill(byte);

const okInspect = (raw: string) => {
	const r = inspectId(raw);
	assert.ok(r.ok, r.ok ? '' : r.message);
	return r as Extract<Inspection, { ok: true }>;
};
const field = (r: Extract<Inspection, { ok: true }>, label: string): string => {
	const f = r.fields.find((x) => x.label === label);
	assert.ok(f, `no field ${label}: ${JSON.stringify(r.fields)}`);
	return f.value;
};
const versionNibble = (id: string) => parseInt(id[14], 16);
const variantBits = (id: string) => parseInt(id[19], 16) >> 2; // top two bits of byte 8

// ---- RFC 9562 Appendix A test vectors --------------------------------------------

test('RFC 9562 A.6: the UUIDv7 example decodes to its fields', () => {
	// "Tuesday, February 22, 2022 2:22:22.00 PM GMT-05:00, represented as 0x017F22E279B0 or 1645557742000"
	// final: 017F22E2-79B0-7CC3-98C4-DC0C0C07398F; rand_a 0xCC3; var 0b10; rand_b 0b01, 0x8C4DC0C0C07398F
	const r = okInspect('017F22E2-79B0-7CC3-98C4-DC0C0C07398F');
	assert.equal(r.kind, 'uuid');
	if (r.kind !== 'uuid') return;
	assert.equal(r.version, 7);
	assert.equal(r.variant, 'rfc9562');
	assert.equal(r.standard, true);
	assert.equal(r.timestampMs, 1645557742000);
	assert.equal(new Date(r.timestampMs!).toISOString(), '2022-02-22T19:22:22.000Z');
	assert.equal(field(r, 'rand_a (12 bits)'), '0xcc3');
	// rand_b = 0b01 followed by 0x8C4DC0C0C07398F → 62-bit value 0x18C4DC0C0C07398F
	assert.equal(field(r, 'rand_b (62 bits)'), '0x18c4dc0c0c07398f');
	assert.equal(r.canonical, '017f22e2-79b0-7cc3-98c4-dc0c0c07398f');
});

test('RFC 9562 A.6: building v7 from the same parts reproduces the example exactly', () => {
	const randA = 0xcc3n;
	const randB = 0x18c4dc0c0c07398fn;
	assert.equal(uuidV7FromParts(1645557742000, (randA << 62n) | randB), '017f22e2-79b0-7cc3-98c4-dc0c0c07398f');
});

test('Postgres 18 docs: uuid_extract_timestamp example agrees', () => {
	// https://www.postgresql.org/docs/18/functions-uuid.html:
	// uuid_extract_timestamp('019535d9-3df7-79fb-b466-fa907fa17f9e') → 2025-02-23 21:46:24.503-05
	const r = okInspect('019535d9-3df7-79fb-b466-fa907fa17f9e');
	assert.equal(new Date(r.timestampMs!).toISOString(), '2025-02-24T02:46:24.503Z');
	assert.equal(r.kind === 'uuid' && r.version, 7);
	// uuid_extract_version('41db1265-8bc1-4ab3-992f-e85799a4af1d') → 4
	assert.equal(okInspect('41db1265-8bc1-4ab3-992f-e85799a4af1d').kind === 'uuid' && (okInspect('41db1265-8bc1-4ab3-992f-e85799a4af1d') as { version: number }).version, 4);
});

test('RFC 9562 A.3: the UUIDv4 example', () => {
	// final: 919108f7-52d1-4320-9bac-f847db4148a8; random_a 0x919108f752d1; ver 0x4; random_b 0x320; var 0b10
	const r = okInspect('919108f7-52d1-4320-9bac-f847db4148a8');
	if (r.kind !== 'uuid') return assert.fail('expected uuid');
	assert.equal(r.version, 4);
	assert.equal(r.variant, 'rfc9562');
	assert.equal(r.timestampMs, null);
	assert.equal(r.canonical.slice(0, 13).replace('-', ''), '919108f752d1'); // random_a
	assert.equal(r.canonical.slice(15, 18), '320'); // random_b
	assert.equal(variantBits(r.canonical), 0b10);
	assert.equal(field(r, 'Timestamp'), 'None (this version carries no time)');
});

test('RFC 9562 A.1 and A.5: v1 and v6 share the timestamp 0x1EC9414C232AB00', () => {
	// "Tuesday, February 22, 2022 2:22:22.000000 PM GMT-05:00"
	for (const [id, version] of [
		['C232AB00-9414-11EC-B3C8-9F6BDECED846', 1],
		['1EC9414C-232A-6B00-B3C8-9F6BDECED846', 6],
	] as const) {
		const r = okInspect(id);
		if (r.kind !== 'uuid') return assert.fail('expected uuid');
		assert.equal(r.version, version);
		assert.equal(r.timestampMs, 1645557742000, id);
		assert.equal(field(r, 'Timestamp (60-bit, 100 ns since 1582-10-15)'), '2022-02-22T19:22:22.000Z (0x1EC9414C232AB00)');
		assert.equal(field(r, 'Clock sequence (14 bits)'), '0x33C8');
		assert.match(field(r, 'Node (48 bits)'), /^9f:6b:de:ce:d8:46 \(multicast bit set/);
	}
	assert.equal(0x1ec9414c232ab00n - GREGORIAN_OFFSET, 16455577420000000n); // 100-ns units since 1970
});

test('Nil and Max UUIDs (RFC 9562 §5.9, §5.10)', () => {
	const nil = okInspect('00000000-0000-0000-0000-000000000000');
	assert.equal(nil.kind === 'uuid' && nil.special, 'nil');
	assert.equal(nil.standard, true);
	const max = okInspect('FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF');
	assert.equal(max.kind === 'uuid' && max.special, 'max');
});

test('other variants and undefined versions are reported, not misread', () => {
	const ms = okInspect('00000000-0000-4000-c000-000000000000'); // byte 8 = 0xc0 → Microsoft
	assert.equal(ms.kind === 'uuid' && ms.variant, 'microsoft');
	assert.equal(ms.standard, false);
	const ncs = okInspect('00000000-0000-4000-0000-000000000001');
	assert.equal(ncs.kind === 'uuid' && ncs.variant, 'ncs');
	const future = okInspect('00000000-0000-4000-e000-000000000000');
	assert.equal(future.kind === 'uuid' && future.variant, 'future');
	const v9 = okInspect('00000000-0000-9000-8000-000000000000');
	assert.equal(v9.standard, false);
	assert.match(v9.summary, /version 9 is not defined/);
	for (const v of [2, 3, 5, 8]) {
		const r = okInspect(`00000000-0000-${v}000-8000-000000000001`);
		assert.equal(r.kind === 'uuid' && r.version, v);
		assert.equal(r.standard, true);
		assert.ok(r.notes.length > 0);
	}
});

test('normalizeId and accepted spellings', () => {
	assert.equal(normalizeId(' {017F22E2-79B0-7CC3-98C4-DC0C0C07398F} '), '017F22E2-79B0-7CC3-98C4-DC0C0C07398F');
	assert.equal(normalizeId('urn:uuid:017f22e2-79b0-7cc3-98c4-dc0c0c07398f'), '017f22e2-79b0-7cc3-98c4-dc0c0c07398f');
	assert.equal(normalizeId('"017f22e2-79b0-7cc3-98c4-dc0c0c07398f"'), '017f22e2-79b0-7cc3-98c4-dc0c0c07398f');
	assert.equal(okInspect('017f22e279b07cc398c4dc0c0c07398f').canonical, '017f22e2-79b0-7cc3-98c4-dc0c0c07398f');
});

test('invalid input gets a specific message', () => {
	const msg = (raw: string) => {
		const r = inspectId(raw);
		assert.equal(r.ok, false, raw);
		return (r as { message: string }).message;
	};
	assert.match(msg(''), /Paste a UUID or a ULID/);
	assert.match(msg('017f22e2-79b0-7cc3-98c4-dc0c0c07398g'), /"g" at position 36 is not a hex digit/);
	assert.match(msg('017f22e2-79b0-7cc3-98c4-dc0c0c07398'), /31 hex digits/);
	assert.match(msg('017f22e279b0-7cc3-98c4-dc0c-0c07398f'), /8-4-4-4-12/);
	assert.match(msg('01ARZ3NDEKTSV4RRFFQ69G5FAI'), /never uses I, L, O or U/);
	assert.match(msg('01ARZ3NDEKTSV4RRFFQ69G5FA!'), /not a Crockford base32 character/);
	assert.match(msg('8ZZZZZZZZZZZZZZZZZZZZZZZZZ'), /overflows 128 bits/);
	assert.match(msg('x'.repeat(65)), /Too long/);
});

// ---- ULID ----------------------------------------------------------------------

test('ULID alphabet: 32 Crockford characters, no I, L, O or U', () => {
	assert.equal(CROCKFORD, '0123456789ABCDEFGHJKMNPQRSTVWXYZ');
	assert.equal(new Set(CROCKFORD).size, 32);
	for (const c of 'ILOU') assert.equal(CROCKFORD.includes(c), false);
});

test('ULID: spec examples decode, and encode → decode round-trips', () => {
	const max = okInspect('7ZZZZZZZZZZZZZZZZZZZZZZZZZ');
	assert.equal(max.timestampMs, MAX_TIMESTAMP_MS); // "epoch time of 281474976710655 or 2 ^ 48 - 1"
	assert.equal(field(max, 'Same 128 bits as a UUID'), 'ffffffff-ffff-ffff-ffff-ffffffffffff');
	// Reference implementation (github.com/ulid/javascript README):
	// ulid(1469918176385) // "01ARYZ6S41TSV4RRFFQ69G5FAV"; decodeTime("01ARYZ6S41TSV4RRFFQ69G5FAV") // 1469918176385
	assert.equal(okInspect('01ARYZ6S41TSV4RRFFQ69G5FAV').timestampMs, 1469918176385);
	assert.equal(ulidFromParts(1469918176385, 0n).slice(0, 10), '01ARYZ6S41');
	assert.equal(okInspect('01arz3ndektsv4rrffq69g5fav').canonical, '01ARZ3NDEKTSV4RRFFQ69G5FAV');
	assert.equal(ulidFromParts(0, 0n), '00000000000000000000000000');
	for (let i = 0; i < 500; i++) {
		const ms = Math.floor((csprng(6).reduce((a, b) => a * 256 + b, 0) / 2 ** 48) * MAX_TIMESTAMP_MS);
		const rand = csprng(10).reduce((a, b) => (a << 8n) | BigInt(b), 0n);
		const id = ulidFromParts(ms, rand);
		assert.equal(id.length, 26);
		assert.match(id, /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
		const r = okInspect(id);
		assert.equal(r.timestampMs, ms);
		assert.equal(field(r, 'Randomness (80 bits)'), '0x' + rand.toString(16).padStart(20, '0'));
	}
});

test('ULID ↔ UUID: the same 128 bits both ways', () => {
	const uuid = field(okInspect('01ARZ3NDEKTSV4RRFFQ69G5FAV'), 'Same 128 bits as a UUID');
	assert.equal(field(okInspect(uuid), 'Same 128 bits as a ULID'), '01ARZ3NDEKTSV4RRFFQ69G5FAV');
	// A v7 UUID read as a ULID keeps its millisecond timestamp.
	const asUlid = field(okInspect('017F22E2-79B0-7CC3-98C4-DC0C0C07398F'), 'Same 128 bits as a ULID');
	assert.equal(okInspect(asUlid).timestampMs, 1645557742000);
});

// ---- Generation: bit-level checks over thousands of samples ----------------------

test('v4: version 4 and variant 10 on every one of 5,000 IDs (getRandomValues path)', () => {
	const seen = new Set<string>();
	for (let i = 0; i < 5000; i++) {
		const id = uuidV4(csprng);
		assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
		assert.equal(versionNibble(id), 4);
		assert.equal(variantBits(id), 0b10);
		seen.add(id);
	}
	assert.equal(seen.size, 5000);
	// Version/variant are forced even when the random bytes are all ones or all zeros.
	assert.equal(uuidV4(fixed(0xff)), 'ffffffff-ffff-4fff-bfff-ffffffffffff');
	assert.equal(uuidV4(fixed(0x00)), '00000000-0000-4000-8000-000000000000');
});

test('v4: crypto.randomUUID path is used when available and has the same bits', () => {
	const ids = generateBatch('v4', 2000, 0, csprng, false, () => webcrypto.randomUUID());
	for (const id of ids) {
		assert.equal(versionNibble(id), 4);
		assert.equal(variantBits(id), 0b10);
	}
	let calls = 0;
	generateBatch('v4', 3, 0, csprng, false, () => (calls++, '00000000-0000-4000-8000-000000000000'));
	assert.equal(calls, 3);
});

test('v7: version 7, variant 10 and the embedded ms on every one of 5,000 IDs', () => {
	const start = Date.UTC(2026, 11, 2, 12, 0, 0);
	const next = createGenerator('v7', csprng);
	for (let i = 0; i < 5000; i++) {
		const ms = start + Math.floor(i / 7); // several IDs per millisecond
		const id = next(ms);
		assert.equal(versionNibble(id), 7);
		assert.equal(variantBits(id), 0b10);
		const r = okInspect(id);
		assert.equal(r.timestampMs, ms);
	}
	assert.equal(uuidV7FromParts(MAX_TIMESTAMP_MS, (1n << 74n) - 1n), 'ffffffff-ffff-7fff-bfff-ffffffffffff');
	assert.equal(uuidV7FromParts(0, 0n), '00000000-0000-7000-8000-000000000000');
});

test('v7 and ULID: strictly increasing, sorted by timestamp, monotonic within a millisecond', () => {
	for (const kind of ['v7', 'ulid'] as const) {
		const next = createGenerator(kind, csprng);
		const ids: string[] = [];
		const base = Date.UTC(2026, 0, 1);
		for (let i = 0; i < 3000; i++) ids.push(next(base + Math.floor(i / 50)));
		const sorted = [...ids].sort();
		assert.deepEqual(ids, sorted, `${kind} batch is in generation order`);
		assert.equal(new Set(ids).size, ids.length);
		// A clock that goes backwards never produces an out-of-order ID.
		const after = next(base - 10_000);
		assert.ok(after > ids[ids.length - 1]);
	}
	// Same millisecond, v7: the random field goes up by a random step from 1 to 2^32
	// (all-zero random bytes give the smallest step, 1).
	const zero = createGenerator('v7', fixed(0));
	assert.equal(zero(1645557742000), '017f22e2-79b0-7000-8000-000000000000');
	assert.equal(zero(1645557742000), '017f22e2-79b0-7000-8000-000000000001');
	let calls = 0;
	const stepped = createGenerator('v7', (n) => (calls++ === 1 ? new Uint8Array(n).fill(0xff) : new Uint8Array(n)));
	const first = stepped(1645557742000);
	const second = stepped(1645557742000); // step bytes ff ff ff ff → +2^32
	const r74 = (id: string) => (BigInt('0x' + id.replace(/-/g, '')) >> 64n & 0xfffn) << 62n | (BigInt('0x' + id.replace(/-/g, '')) & ((1n << 62n) - 1n));
	assert.equal(r74(second) - r74(first), 2n ** 32n);
	// Same millisecond, ULID: exactly one more, as the ULID spec says.
	const ulid = createGenerator('ulid', fixed(0));
	assert.equal(ulid(1469918176385), '01ARYZ6S410000000000000000');
	assert.equal(ulid(1469918176385), '01ARYZ6S410000000000000001');
});

test('v7 and ULID: a full random field rolls the timestamp forward instead of overflowing', () => {
	const v7 = createGenerator('v7', fixed(0xff));
	assert.equal(v7(1000), formatUuid(new Uint8Array([0, 0, 0, 0, 0x03, 0xe8, 0x7f, 0xff, 0xbf, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])));
	const rolled = okInspect(v7(1000)); // max field + a step of 2^32 overflows 74 bits
	assert.equal(rolled.timestampMs, 1001);
	const ulid = createGenerator('ulid', fixed(0xff));
	ulid(1000);
	assert.equal(okInspect(ulid(1000)).timestampMs, 1001);
	assert.throws(() => createGenerator('v7', csprng)(MAX_TIMESTAMP_MS + 1), RangeError);
});

test('bulk: count validation and batch output', () => {
	assert.deepEqual(parseCount('1'), { ok: true, value: 1 });
	assert.deepEqual(parseCount('1,000'), { ok: true, value: 1000 });
	for (const bad of ['', '0', '1001', '2.5', '-3', 'ten']) assert.equal(parseCount(bad).ok, false, bad);
	const upper = generateBatch('v7', 1000, Date.now(), csprng, true);
	assert.equal(upper.length, 1000);
	assert.ok(upper.every((id) => /^[0-9A-F]{8}-[0-9A-F]{4}-7[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/.test(id)));
	assert.deepEqual(upper, [...upper].sort());
	const ulids = generateBatch('ulid', 10, Date.now(), csprng, false);
	assert.ok(ulids.every((id) => /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(id)));
});

test('no inspection output contains NaN, Infinity, undefined or Invalid Date', () => {
	const inputs = [
		'00000000-0000-1000-8000-000000000000',
		'ffffffff-ffff-1fff-bfff-ffffffffffff',
		'00000000-0000-6000-8000-000000000000',
		'ffffffff-ffff-6fff-bfff-ffffffffffff',
		'ffffffff-ffff-7fff-bfff-ffffffffffff',
		'00000000000000000000000000',
		'7ZZZZZZZZZZZZZZZZZZZZZZZZZ',
		...generateBatch('v7', 20, 0, csprng),
		...generateBatch('ulid', 20, MAX_TIMESTAMP_MS, csprng),
	];
	for (const raw of inputs) {
		const r = inspectId(raw);
		assert.doesNotMatch(JSON.stringify(r), /NaN|Infinity|undefined|Invalid Date/, raw);
	}
});
