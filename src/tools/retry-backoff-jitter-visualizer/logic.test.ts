import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	DEFAULTS,
	HASH_KEYS,
	STRATEGIES,
	buildReport,
	compareStrategies,
	delayRange,
	mulberry32,
	parseInput,
	peakInWindow,
	rubySnippet,
	sanitizeShared,
	simulate,
	toHashState,
	type RawInput,
	type Settings,
} from './logic.ts';
import { decodeHashState, encodeHashState } from '../_shared/hash-state.ts';

const ok = (raw: RawInput): Settings => {
	const r = parseInput(raw);
	if (!r.ok) assert.fail(`expected valid input, got ${JSON.stringify(r.errors)}`);
	return r.value;
};
const near = (actual: number, expected: number, eps = 1e-9, msg = '') => assert.ok(Math.abs(actual - expected) <= eps, `${msg} ${actual} != ${expected}`);
const s = (o: Partial<Settings>): Settings => ({ ...DEFAULTS, ...o });

// Oracle values below were computed independently in Python (same algorithm, separate code).
test('oracle: mulberry32 seed 42 and seed 0 produce the reference sequence', () => {
	const r = mulberry32(42);
	assert.equal(r(), 0.6011037519201636);
	assert.equal(r(), 0.44829055899754167);
	assert.equal(r(), 0.8524657934904099);
	const z = mulberry32(0);
	assert.equal(z(), 0.26642920868471265);
	assert.equal(z(), 0.0003297457005828619);
});

test('oracle: capped exponential, base 1 s, cap 60 s, multiplier 2: 1, 2, 4 … 32, 60, 60 (total 183 s)', () => {
	const st = s({ strategy: 'exponential', attempts: 8, base: 1, cap: 60 });
	const d = Array.from({ length: 8 }, (_, a) => delayRange(st, a).min);
	assert.deepEqual(d, [1, 2, 4, 8, 16, 32, 60, 60]);
	const sim = simulate(st);
	assert.equal(sim.lastArrival, 183);
	assert.equal(sim.peak.count, 100); // every client retries at 1, 3, 7, … s
	assert.equal(sim.peakNoJitter, 100);
});

test('oracle: AWS formulas — full jitter [0, temp], equal jitter [temp/2, temp], decorrelated bounds', () => {
	const full = delayRange(s({ strategy: 'full', base: 1, cap: 60 }), 3);
	assert.deepEqual(full, { min: 0, expected: 4, max: 8 });
	const equal = delayRange(s({ strategy: 'equal', base: 1, cap: 60 }), 3);
	assert.deepEqual(equal, { min: 4, expected: 6, max: 8 });
	const dec = delayRange(s({ strategy: 'decorrelated', base: 1, cap: 60 }), 1);
	assert.deepEqual(dec, { min: 1, expected: null, max: 9 }); // ≤ 3·3·base
	assert.equal(delayRange(s({ strategy: 'decorrelated', base: 1, cap: 60 }), 5).max, 60); // capped
	assert.equal(delayRange(s({ strategy: 'full', base: 1, cap: 5 }), 6).max, 5);
});

test('oracle: seeded samples, one client, seed 42 (base 1 s, cap 60 s)', () => {
	const B = { base: 1, cap: 60 };
	const full = simulate(s({ ...B, strategy: 'full', clients: 1, attempts: 3 })).sample[0];
	near(full[0], 0.6011037519201636);
	near(full[1], 0.8965811179950833);
	near(full[2], 3.4098631739616394);
	const equal = simulate(s({ ...B, strategy: 'equal', clients: 1, attempts: 3 })).sample[0];
	near(equal[0], 0.8005518759600818);
	near(equal[1], 1.4482905589975417);
	near(equal[2], 3.7049315869808197);
	const dec = simulate(s({ ...B, strategy: 'decorrelated', clients: 1, attempts: 3 })).sample[0];
	near(dec[0], 2.2022075038403273);
	near(dec[1], 3.5133959397779417);
	near(dec[2], 9.132683779455952);
	const sk = simulate(s({ strategy: 'sidekiq', clients: 1, attempts: 2 })).sample[0];
	assert.equal(sk[0], 15 + 6); // 0**4 + 15 + floor(0.601… × 10)
	assert.equal(sk[1], 16 + 8); // 1 + 15 + floor(0.448… × 20)
	const aj = simulate(s({ strategy: 'activejob', clients: 1, attempts: 2 })).sample[0];
	near(aj[0], 3 + 0.6011037519201636 * 0.15);
	near(aj[1], 18 + 0.44829055899754167 * 16 * 0.15);
});

test('oracle (§8.1): Sidekiq 8.x default, 25 retries — expected total 1,763,395 + 1,612.5 s', () => {
	const st = s({ strategy: 'sidekiq', attempts: 25 });
	let min = 0;
	let exp = 0;
	let max = 0;
	for (let a = 0; a < 25; a++) {
		const r = delayRange(st, a);
		min += r.min;
		exp += r.expected as number;
		max += r.max;
	}
	assert.equal(min, 1763395);
	near(exp - min, 1612.5);
	assert.equal(max - min, 3225);
	assert.deepEqual(delayRange(st, 0), { min: 15, expected: 19.5, max: 24 });
});

test('oracle (§8.1): Active Job polynomially_longer, 4 retries, jitter 0.15 — 362 s min, 388.55 s expected, 415.1 s max', () => {
	const st = s({ strategy: 'activejob', attempts: 4 });
	const rows = Array.from({ length: 4 }, (_, a) => delayRange(st, a));
	assert.deepEqual(rows.map((r) => r.min), [3, 18, 83, 258]);
	near(rows.reduce((t, r) => t + (r.expected as number), 0), 388.55, 1e-9);
	near(rows.reduce((t, r) => t + r.max, 0), 362 + 53.1, 1e-9);
});

test('linear and constant strategies', () => {
	const lin = s({ strategy: 'linear', base: 1, cap: 5, attempts: 6 });
	assert.deepEqual(Array.from({ length: 6 }, (_, a) => delayRange(lin, a).min), [1, 2, 3, 4, 5, 5]);
	const c = s({ strategy: 'constant', base: 2.5 });
	assert.deepEqual(delayRange(c, 7), { min: 2.5, expected: 2.5, max: 2.5 });
});

test('every random sample stays inside its theoretical bounds (10,000 clients)', () => {
	for (const strategy of ['full', 'equal', 'decorrelated', 'sidekiq', 'activejob'] as const) {
		const sim = simulate(s({ strategy, clients: 10000, attempts: 10, seed: 7 }));
		for (const p of sim.perAttempt) {
			assert.ok(p.sampledMin >= p.min - 1e-9, `${strategy} attempt ${p.attempt} min ${p.sampledMin} < ${p.min}`);
			assert.ok(p.sampledMax <= p.max + 1e-9, `${strategy} attempt ${p.attempt} max ${p.sampledMax} > ${p.max}`);
		}
	}
});

test('simulated means converge on the closed-form expectation', () => {
	const sim = simulate(s({ strategy: 'full', clients: 10000, attempts: 6, seed: 1 }));
	for (const p of sim.perAttempt) near(p.sampledMean, p.expected as number, 0.03 * (p.max || 1), `full attempt ${p.attempt}`);
	const eq = simulate(s({ strategy: 'equal', clients: 10000, attempts: 6, seed: 2 }));
	for (const p of eq.perAttempt) near(p.sampledMean, p.expected as number, 0.02 * p.max, `equal attempt ${p.attempt}`);
});

test('jitter spreads retries: the peak drops well below the no-jitter peak', () => {
	// Base 1 s: near-zero full-jitter waits bunch the early retries (1,283 in one second vs 1,000).
	const sim = simulate(s({ strategy: 'full', clients: 1000, attempts: 8, base: 1, cap: 60 }));
	assert.equal(sim.peakNoJitter, 1000);
	assert.ok(sim.peak.count > 1000);
	const late = simulate(s({ strategy: 'full', clients: 1000, attempts: 8, base: 10, cap: 600 }));
	assert.ok(late.peak.count < 200, `peak ${late.peak.count}`);
	assert.equal(sim.arrivals.length, 8000);
	assert.equal(sim.bins.reduce((t, b) => t + b.count, 0), 8000);
});

test('same seed, same result; different seed, different result', () => {
	const a = simulate(s({ strategy: 'decorrelated', seed: 99 }));
	const b = simulate(s({ strategy: 'decorrelated', seed: 99 }));
	const c = simulate(s({ strategy: 'decorrelated', seed: 100 }));
	assert.deepEqual(Array.from(a.arrivals), Array.from(b.arrivals));
	assert.notDeepEqual(Array.from(a.arrivals), Array.from(c.arrivals));
});

test('peakInWindow uses half-open windows', () => {
	assert.deepEqual(peakInWindow([0, 0.5, 0.99, 1, 2], 1), { count: 3, start: 0 });
	assert.deepEqual(peakInWindow([], 1), { count: 0, start: 0 });
	assert.equal(peakInWindow([5, 5, 5], 0.001).count, 3);
});

test('validation: ranges, whole numbers, cap ≥ base, unknown strategy, hostile text', () => {
	const bad = (raw: RawInput, field: string) => {
		const r = parseInput(raw);
		assert.equal(r.ok, false);
		if (!r.ok) assert.ok(r.errors.some((e) => e.field === field), JSON.stringify(r.errors));
	};
	bad({ cap: '0.5', base: '1' }, 'cap');
	bad({ attempts: '0' }, 'attempts');
	bad({ attempts: '26' }, 'attempts');
	bad({ clients: '10001' }, 'clients');
	bad({ seed: '1.5' }, 'seed');
	bad({ seed: '-1' }, 'seed');
	bad({ base: '0' }, 'base');
	bad({ mult: '0.5' }, 'mult');
	bad({ window: 'abc' }, 'window');
	bad({ strategy: '<img src=x>' }, 'strategy');
	bad({ base: 'NaN' }, 'base');
	bad({ base: 'Infinity' }, 'base');
	assert.ok(parseInput({}).ok);
	const fixed = parseInput({ strategy: 'sidekiq' });
	assert.ok(fixed.ok && fixed.warnings.length === 1);
});

test('report: synchronized strategies trigger the CTA; jittered ones do not; one client never does', () => {
	const sync = buildReport(ok({ strategy: 'exponential' }));
	assert.equal(sync.verdictKind, 'synchronized');
	assert.equal(sync.cta, true);
	assert.equal(sync.tone, 'risk');
	const spread = buildReport(ok({ strategy: 'full' }));
	assert.equal(spread.cta, false);
	assert.equal(spread.verdictKind, 'spread');
	assert.match(spread.verdict, /without the randomness/);
	// Active Job's first-retry jitter is at most 0.15 s, so 100 clients still share one 1 s window.
	const aj = buildReport(ok({ strategy: 'activejob' }));
	assert.equal(aj.verdictKind, 'bunched');
	assert.equal(aj.cta, true);
	const one = buildReport(ok({ strategy: 'constant', clients: '1' }));
	assert.equal(one.cta, false);
	for (const strategy of STRATEGIES) {
		const r = buildReport(ok({ strategy }));
		assert.doesNotMatch(r.plainText, /NaN|Infinity|undefined/, strategy);
	}
});

test('comparison table covers every strategy and never yields NaN', () => {
	const rows = compareStrategies(DEFAULTS);
	assert.equal(rows.length, STRATEGIES.length);
	for (const r of rows) {
		assert.equal(r.delays.length, DEFAULTS.attempts);
		for (const d of r.delays) assert.ok(Number.isFinite(d), r.strategy);
	}
	assert.equal(rows.find((r) => r.strategy === 'decorrelated')?.simulated, true);
});

test('Ruby snippets: the formula, the round-up for Sidekiq, and executions − 1 for Active Job', () => {
	const full = rubySnippet(s({ strategy: 'full' }));
	assert.match(full, /ceiling = \[300, 5 \* 2\*\*count\]\.min/);
	assert.match(full, /\[\(rand \* ceiling\)\.ceil, 1\]\.max/);
	assert.match(full, /retry_on TransientError, attempts: 9, wait: ->\(executions\)/);
	assert.match(full, /2\*\*\(executions - 1\)/);
	assert.match(rubySnippet(s({ strategy: 'decorrelated' })), /needs the previous sleep/);
	assert.match(rubySnippet(s({ strategy: 'activejob' })), /wait: :polynomially_longer/);
	assert.match(rubySnippet(s({ strategy: 'constant', base: 0.5 })), /wait: 0\.5\.seconds, jitter: 0\.0/);
	for (const strategy of STRATEGIES) assert.doesNotMatch(rubySnippet(s({ strategy })), /NaN|undefined/);
});

test('share link round-trips exactly and is re-validated', () => {
	const st = ok({ strategy: 'equal', base: '0.25', cap: '30', mult: '3', attempts: '12', clients: '500', seed: '123456', window: '0.5' });
	const hash = encodeHashState(toHashState(st));
	assert.ok(hash);
	const back = decodeHashState(hash as string, HASH_KEYS);
	assert.deepEqual(ok(back as RawInput), st);
	const evil = decodeHashState('#v=1&strategy=eval&clients=1e9&other=x', HASH_KEYS) as RawInput;
	assert.equal((evil as Record<string, string>).other, undefined);
	assert.equal(parseInput(evil).ok, false);
});

test('share link: invalid values are dropped one by one and reported', () => {
	const { raw, dropped } = sanitizeShared({ strategy: 'nope', base: '10', cap: '5', clients: '20', seed: '-3', window: '2' });
	assert.deepEqual(dropped.sort(), ['cap', 'seed', 'strategy']);
	assert.deepEqual(raw, { base: '10', clients: '20', window: '2' });
	assert.ok(parseInput(raw).ok);
	assert.deepEqual(sanitizeShared({ base: '0.5', cap: '2' }), { raw: { base: '0.5', cap: '2' }, dropped: [] });
});
