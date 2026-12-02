import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	MAX_NS,
	RANGE_MESSAGE,
	UNITS,
	convert,
	detectUnit,
	floorDivMod,
	formatScaled,
	instantsForWall,
	parseInput,
	relativeTime,
	rubyAtArgs,
	rubySnippet,
	type Parsed,
} from './logic.ts';

const NOW = new Date(Date.UTC(2026, 11, 2, 12, 0, 0)); // fixed clock for every test

const ok = (p: Parsed) => {
	assert.ok(p.ok, p.ok ? '' : p.message);
	return p as Extract<Parsed, { ok: true }>;
};
const nsOf = (raw: string, unit: Parameters<typeof parseInput>[1] = 'auto', tz = 'UTC'): bigint => {
	const p = ok(parseInput(raw, unit, tz));
	assert.notEqual(p.kind, 'now');
	return (p as { ns: bigint }).ns;
};
const errorOf = (raw: string, unit: Parameters<typeof parseInput>[1] = 'auto', tz = 'UTC'): string => {
	const p = parseInput(raw, unit, tz);
	assert.equal(p.ok, false, `expected an error for ${raw}`);
	return (p as { message: string }).message;
};

test('detectUnit: digit-count bands', () => {
	assert.equal(detectUnit(1), 's');
	assert.equal(detectUnit(10), 's');
	assert.equal(detectUnit(11), 's');
	assert.equal(detectUnit(12), 'ms');
	assert.equal(detectUnit(13), 'ms');
	assert.equal(detectUnit(14), 'ms');
	assert.equal(detectUnit(15), 'us');
	assert.equal(detectUnit(16), 'us');
	assert.equal(detectUnit(17), 'us');
	assert.equal(detectUnit(18), 'ns');
	assert.equal(detectUnit(19), 'ns');
});

test('parseInput: present-day values in each unit decode to the same instant', () => {
	const expected = 1_700_000_000_000_000_000n;
	for (const [raw, unit] of [
		['1700000000', 's'],
		['1700000000000', 'ms'],
		['1700000000000000', 'us'],
		['1700000000000000000', 'ns'],
	] as const) {
		const p = ok(parseInput(raw, 'auto', 'UTC')) as Extract<Parsed, { kind: 'epoch' }>;
		assert.equal(p.kind, 'epoch');
		assert.equal(p.unit, unit, raw);
		assert.equal(p.detected, true);
		assert.equal(p.ns, expected, raw);
	}
	assert.equal(convert(expected, 'UTC', NOW).isoUtc, '2023-11-14T22:13:20Z');
});

test('parseInput: the unit override wins over detection', () => {
	const p = ok(parseInput('1700000000', 'ms', 'UTC')) as Extract<Parsed, { kind: 'epoch' }>;
	assert.equal(p.unit, 'ms');
	assert.equal(p.detected, false);
	assert.equal(convert(p.ns, 'UTC', NOW).isoUtc, '1970-01-20T16:13:20Z');
});

test('BigInt keeps every nanosecond digit (a Number would not)', () => {
	const ns = nsOf('1700000000123456789');
	assert.equal(ns, 1_700_000_000_123_456_789n);
	const c = convert(ns, 'UTC', NOW);
	assert.equal(c.epoch.ns, '1700000000123456789');
	assert.equal(c.epoch.us, '1700000000123456.789');
	assert.equal(c.epoch.ms, '1700000000123.456789');
	assert.equal(c.epoch.s, '1700000000.123456789');
	assert.equal(c.isoUtc, '2023-11-14T22:13:20.123456789Z');
	assert.equal(c.digits, 9);
	assert.notEqual(String(Number('1700000000123456789')), '1700000000123456789'); // why BigInt is needed
});

test('Sidekiq payload timestamps: 7.x float seconds and 8.x integer milliseconds', () => {
	// Sidekiq 8.0.0 Changes.md: "created_at" => 1234567890.123456 -> "created_at" => 1234567890123
	const v7 = convert(nsOf('1234567890.123456'), 'UTC', NOW);
	assert.equal(v7.isoUtc, '2009-02-13T23:31:30.123456Z');
	const v8 = convert(nsOf('1234567890123'), 'UTC', NOW);
	assert.equal(v8.isoUtc, '2009-02-13T23:31:30.123Z');
});

test('separators: underscores and thousands commas between digits', () => {
	assert.equal(nsOf('1_700_000_000'), 1_700_000_000_000_000_000n);
	assert.equal(nsOf('1,700,000,000'), 1_700_000_000_000_000_000n);
});

test('negative epochs: before 1970, sub-second part floored correctly', () => {
	const c = convert(nsOf('-1'), 'UTC', NOW);
	assert.equal(c.isoUtc, '1969-12-31T23:59:59Z');
	const half = convert(nsOf('-0.5'), 'UTC', NOW);
	assert.equal(half.isoUtc, '1969-12-31T23:59:59.500Z');
	assert.equal(half.epoch.s, '-0.5');
	assert.equal(half.epoch.ms, '-500');
	assert.equal(rubyAtArgs(nsOf('-0.5')), '-1, 500, :millisecond');
	assert.equal(convert(nsOf('-62135596800'), 'UTC', NOW).isoUtc, '0001-01-01T00:00:00Z');
});

test('range: ±8.64e15 ms is accepted, one more is rejected with a clear message', () => {
	const max = convert(nsOf('8640000000000000', 'ms'), 'UTC', NOW);
	assert.equal(max.isoUtc, '+275760-09-13T00:00:00Z');
	assert.equal(max.httpDate, null);
	assert.equal(max.rfc2822, null);
	const min = convert(nsOf('-8640000000000000', 'ms'), 'UTC', NOW);
	assert.equal(min.isoUtc, '-271821-04-20T00:00:00Z');
	assert.ok(errorOf('8640000000000001', 'ms').startsWith(RANGE_MESSAGE));
	assert.ok(errorOf('8640000000000000000000001').startsWith(RANGE_MESSAGE));
	assert.match(errorOf('99999999999999999999999'), /Read as nanoseconds \(23 digits\)/);
	assert.equal(nsOf('8640000000000000000000', 'ns'), MAX_NS);
});

test('fractions: truncated past nanosecond precision, with a warning', () => {
	const p = ok(parseInput('1.0000000019', 'auto', 'UTC')) as Extract<Parsed, { kind: 'epoch' }>;
	assert.equal(p.ns, 1_000_000_001n);
	assert.equal(p.warnings.length, 1);
	const q = ok(parseInput('1700000000000000000.5', 'auto', 'UTC')) as Extract<Parsed, { kind: 'epoch' }>;
	assert.equal(q.ns, 1_700_000_000_000_000_000n);
	assert.match(q.warnings[0], /decimal part was dropped/);
});

test('ISO 8601: Z, offsets, fractions and expanded years', () => {
	assert.equal(nsOf('2023-11-14T22:13:20Z'), 1_700_000_000_000_000_000n);
	assert.equal(nsOf('2023-11-14T17:13:20-05:00'), 1_700_000_000_000_000_000n);
	assert.equal(nsOf('2023-11-15T03:43:20+0530'), 1_700_000_000_000_000_000n);
	assert.equal(nsOf('2023-11-14 22:13:20.123456789z'), 1_700_000_000_123_456_789n);
	assert.equal(nsOf('2023-11-14T22:13:20,5Z'), 1_700_000_000_500_000_000n);
	assert.equal(nsOf('+275760-09-13T00:00:00Z'), MAX_NS);
	assert.equal(nsOf('1970-01-01'), 0n); // date only, no offset → wall time in the chosen zone (UTC here)
	assert.equal(nsOf('2024-02-29T00:00Z'), 1_709_164_800_000_000_000n);
});

test('ISO 8601 without an offset is wall time in the chosen zone (DST gap and overlap)', () => {
	const p = ok(parseInput('2026-11-01T01:30:00', 'auto', 'America/New_York')) as Extract<Parsed, { kind: 'iso' }>;
	assert.equal(convert(p.ns, 'UTC', NOW).isoUtc, '2026-11-01T05:30:00Z'); // first 01:30 (EDT)
	assert.equal(p.hasOffset, false);
	assert.equal(p.warnings.length, 2);
	assert.match(errorOf('2026-03-08T02:30:00', 'auto', 'America/New_York'), /does not exist in America\/New_York/);
	assert.equal(instantsForWall(Date.UTC(2026, 2, 8, 2, 30), 'America/New_York').length, 0);
	assert.equal(instantsForWall(Date.UTC(2026, 10, 1, 1, 30), 'America/New_York').length, 2);
	assert.equal(nsOf('2026-07-01T12:00', 'auto', 'Asia/Kolkata'), BigInt(Date.UTC(2026, 6, 1, 6, 30)) * 1_000_000n);
});

test('ISO 8601: impossible dates and times are explained', () => {
	assert.match(errorOf('2023-02-29T00:00:00Z'), /Day 29 does not exist in that month, which has 28 days/);
	assert.match(errorOf('2023-13-01T00:00:00Z'), /Month 13 does not exist/);
	assert.match(errorOf('2023-01-01T24:00:00Z'), /use 00:00 on the next day/);
	assert.match(errorOf('2016-12-31T23:59:60Z'), /leap second/);
	assert.match(errorOf('2023-01-01T00:60:00Z'), /Minutes run from 00 to 59/);
	assert.match(errorOf('2023-01-01T00:00:00+24:00'), /offset must be Z/);
	assert.match(errorOf('2023-1-1'), /Not a valid ISO 8601 date/);
	assert.match(errorOf('-000000-01-01T00:00:00Z'), /Year -000000/);
});

test('parseInput: now, empty, exponent, junk and oversized input', () => {
	assert.deepEqual(parseInput(' NOW ', 'auto', 'UTC'), { ok: true, kind: 'now' });
	assert.match(errorOf(''), /Enter a Unix timestamp/);
	assert.match(errorOf('1.7e9'), /without an exponent/);
	assert.match(errorOf('yesterday'), /Not a timestamp or date/);
	assert.match(errorOf('1'.repeat(65)), /at most 64/);
	assert.match(errorOf('0x6553f100'), /Not a timestamp or date/);
});

test('convert: zone outputs, RFC 2822 and HTTP-date (checked against Ruby 3.4 + ActiveSupport 8.1)', () => {
	const c = convert(1_700_000_000_000_000_000n, 'America/New_York', NOW);
	assert.equal(c.isoZone, '2023-11-14T17:13:20-05:00');
	assert.equal(c.offset, '-05:00');
	assert.equal(c.rfc2822, 'Tue, 14 Nov 2023 17:13:20 -0500');
	assert.equal(c.httpDate, 'Tue, 14 Nov 2023 22:13:20 GMT'); // Time#httpdate
	assert.match(c.local, /^Tuesday, 14 November 2023 at 17:13:20 /);
	assert.equal(convert(0n, 'Asia/Kolkata', NOW).isoZone, '1970-01-01T05:30:00+05:30');
	assert.equal(convert(0n, 'UTC', NOW).isoZone, '1970-01-01T00:00:00Z');
	// Summer time: same zone, different offset.
	assert.equal(convert(nsOf('2026-07-01T12:00:00Z'), 'Europe/London', NOW).isoZone, '2026-07-01T13:00:00+01:00');
});

test('relativeTime: whole units, past and future, from an injected now', () => {
	const at = (ms: number) => BigInt(NOW.getTime() + ms) * 1_000_000n;
	assert.equal(relativeTime(at(0), NOW), 'now');
	assert.equal(relativeTime(at(-999), NOW), 'now');
	assert.equal(relativeTime(at(-1000), NOW), '1 second ago');
	assert.equal(relativeTime(at(-3 * 86_400_000), NOW), '3 days ago');
	assert.equal(relativeTime(at(2 * 3_600_000 + 5), NOW), 'in 2 hours');
	assert.equal(relativeTime(at(-14 * 86_400_000), NOW), '2 weeks ago');
	assert.equal(relativeTime(1_700_000_000_000_000_000n, NOW), '3 years ago');
	assert.equal(relativeTime(-8_640_000_000_000_000_000_000n, NOW), '273,847 years ago');
});

test('formatScaled and floorDivMod', () => {
	assert.equal(formatScaled(1_500_000_000n, 1_000_000_000n), '1.5');
	assert.equal(formatScaled(-1n, 1_000_000_000n), '-0.000000001');
	assert.equal(formatScaled(0n, 1_000n), '0');
	assert.deepEqual(floorDivMod(-1n, 1000n), [-1n, 999n]);
	assert.deepEqual(floorDivMod(1999n, 1000n), [1n, 999n]);
});

test('Ruby: Time.at arguments use the coarsest exact unit', () => {
	assert.equal(rubyAtArgs(1_700_000_000_000_000_000n), '1700000000');
	assert.equal(rubyAtArgs(1_700_000_000_123_000_000n), '1700000000, 123, :millisecond');
	assert.equal(rubyAtArgs(1_700_000_000_123_456_000n), '1700000000, 123456, :usec');
	assert.equal(rubyAtArgs(1_700_000_000_123_456_789n), '1700000000, 123456789, :nsec');
});

test('Ruby snippet: results verified by running them on Ruby 3.4.7 / ActiveSupport 8.1.4.1', () => {
	const ns = 1_700_000_000_123_000_000n;
	const s = rubySnippet(ns, 'America/New_York', convert(ns, 'America/New_York', NOW));
	for (const line of [
		't = Time.at(1700000000, 123, :millisecond).utc',
		't.iso8601(3)  # => "2023-11-14T22:13:20.123Z"',
		't.to_i  # => 1700000000',
		'(t.to_r * 1000).floor  # => 1700000000123 (milliseconds)',
		't.nsec  # => 123000000',
		't.httpdate  # => "Tue, 14 Nov 2023 22:13:20 GMT"',
		'Time.at(1700000000, 123, :millisecond, in: "-05:00")',
		'Time.zone.at(1700000000, 123, :millisecond) # in config.time_zone',
		'ActiveSupport::TimeZone["America/New_York"].at(1700000000, 123, :millisecond).iso8601(3)  # => "2023-11-14T17:13:20.123-05:00"',
	]) {
		assert.ok(s.split('\n').includes(line), `missing: ${line}\n---\n${s}`);
	}
	// Never a zone name in core Time.at's in: (Ruby raises ArgumentError for one).
	assert.doesNotMatch(s, /in: "America/);
	// Expanded years: Ruby has no ±YYYYYY form, so no result comments are printed.
	const far = 8_640_000_000_000_000_000_000n;
	assert.doesNotMatch(rubySnippet(far, 'UTC', convert(far, 'UTC', NOW)), /# =>/);
});

test('no output ever contains NaN, Infinity, undefined or Invalid Date', () => {
	const zones = ['UTC', 'America/New_York', 'Asia/Kolkata', 'Pacific/Kiritimati', 'Australia/Lord_Howe', 'America/St_Johns'];
	const inputs = ['0', '-1', '1', '1700000000', '1700000000123', '1700000000123456', '1700000000123456789', '-8640000000000000000000', '8640000000000000000000', '253402300799', '-62135596801', '1883-11-18T12:00:00Z', '0000-01-01T00:00:00Z'];
	for (const zone of zones) {
		for (const raw of inputs) {
			for (const unit of ['auto', ...UNITS] as const) {
				const p = parseInput(raw, unit, zone);
				if (!p.ok) {
					assert.doesNotMatch(p.message, /NaN|Infinity|undefined|Invalid Date/);
					continue;
				}
				if (p.kind === 'now') continue;
				const c = convert(p.ns, zone, NOW);
				const text = JSON.stringify(c) + rubySnippet(p.ns, zone, c);
				assert.doesNotMatch(text, /NaN|Infinity|undefined|Invalid Date/, `${raw} ${unit} ${zone}`);
			}
		}
	}
});
