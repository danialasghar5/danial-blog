// Retry backoff and jitter strategies (TOOLS_ROADMAP.md §7 #3). Pure functions:
// no DOM, no Date, no Math.random. Randomness comes from a seeded PRNG passed in,
// so every simulation is reproducible from its seed and testable.
//
// Sources (verified 2026-11-30):
//   AWS Architecture Blog, "Exponential Backoff And Jitter", Marc Brooker, 4 March 2015
//   (https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/):
//     exponential   sleep = min(cap, base * 2 ** attempt)
//     full jitter   sleep = random_between(0, min(cap, base * 2 ** attempt))
//     equal jitter  temp = min(cap, base * 2 ** attempt); sleep = temp / 2 + random_between(0, temp / 2)
//     decorrelated  sleep = min(cap, random_between(base, sleep * 3))
//   The post does not give the first `sleep` for decorrelated jitter. Its companion simulator
//   (github.com/aws-samples/aws-arch-backoff-simulator, src/backoff_simulator.py, ExpoBackoffDecorr)
//   starts from sleep = base, and so does this tool.
//   Attempt numbering: this tool uses attempt = 0 for the first retry, so the first exponential
//   delay is `base`. The simulator increments its counter before the first backoff (attempt 1).
//   The multiplier (2 in the post) is an input; 2 reproduces the post exactly.
//   Sidekiq 8.x default and Active Job :polynomially_longer use the formulas verified in
//   TOOLS_ROADMAP.md §8.1 (lib/sidekiq/job_retry.rb; activejob/lib/active_job/exceptions.rb).

import { failure, parseChoice, parseNumberField, success, type FieldError, type FieldResult, type NumberRule, type Result } from '../_shared/validate.ts';
import { formatNumber } from '../_shared/format.ts';

export const STRATEGIES = ['constant', 'linear', 'exponential', 'full', 'equal', 'decorrelated', 'sidekiq', 'activejob'] as const;
export type Strategy = (typeof STRATEGIES)[number];

export const STRATEGY_LABEL: Record<Strategy, string> = {
	constant: 'Constant',
	linear: 'Linear',
	exponential: 'Exponential (no jitter)',
	full: 'Full jitter',
	equal: 'Equal jitter',
	decorrelated: 'Decorrelated jitter',
	sidekiq: 'Sidekiq 8.x default',
	activejob: 'Active Job polynomially_longer',
};

/** Strategies whose delays ignore base, cap and multiplier (fixed formulas). */
export const FIXED_FORMULA: readonly Strategy[] = ['sidekiq', 'activejob'];
/** Strategies with no randomness: every client retries at the same instants. */
export const DETERMINISTIC: readonly Strategy[] = ['constant', 'linear', 'exponential'];

/** Active Job retry_jitter default with load_defaults 6.1+ (§8.1). */
export const ACTIVE_JOB_JITTER = 0.15;

export interface Settings {
	strategy: Strategy;
	/** Base delay, seconds. */
	base: number;
	/** Cap, seconds. */
	cap: number;
	/** Growth factor for exponential, full and equal jitter (2 in the AWS post). */
	mult: number;
	/** Retries per client. */
	attempts: number;
	/** Clients that fail at the same moment. */
	clients: number;
	seed: number;
	/** Window for the peak count, seconds. */
	window: number;
}

export const DEFAULTS: Settings = {
	strategy: 'full',
	base: 5,
	cap: 300,
	mult: 2,
	attempts: 8,
	clients: 100,
	seed: 42,
	window: 1,
};

export const HASH_KEYS = ['strategy', 'base', 'cap', 'mult', 'attempts', 'clients', 'seed', 'window'] as const;
export type RawInput = Partial<Record<(typeof HASH_KEYS)[number], string>>;

export const LIMITS = {
	base: { min: 0.001, max: 3600 },
	cap: { max: 86400 },
	mult: { min: 1, max: 10 },
	attempts: { min: 1, max: 25 },
	clients: { min: 1, max: 10000 },
	seed: { min: 0, max: 4294967295 },
	window: { min: 0.001, max: 3600 },
} as const;

function take(r: FieldResult<number | undefined>, fallback: number, errors: FieldError[]): number {
	if (r.ok && r.value !== undefined) return r.value;
	if (!r.ok) errors.push(r.error);
	return fallback;
}

/** Validate untrusted text (form or share link). Every field is checked; all errors are returned. */
export function parseInput(raw: RawInput = {}): Result<Settings> {
	const errors: FieldError[] = [];
	const str = (k: keyof RawInput) => raw[k] ?? String(DEFAULTS[k]);
	const num = (k: keyof RawInput, rule: Omit<NumberRule, 'field'>) => take(parseNumberField(str(k), { field: k, ...rule }), DEFAULTS[k] as number, errors);

	const sr = parseChoice(str('strategy'), STRATEGIES, 'strategy', 'Strategy');
	if (!sr.ok) errors.push(sr.error);
	const strategy = sr.ok ? sr.value : DEFAULTS.strategy;
	const base = num('base', { label: 'Base delay', min: LIMITS.base.min, max: LIMITS.base.max });
	const cap = num('cap', { label: 'Cap', min: LIMITS.base.min, max: LIMITS.cap.max });
	const mult = num('mult', { label: 'Multiplier', min: LIMITS.mult.min, max: LIMITS.mult.max });
	const attempts = num('attempts', { label: 'Retries', min: LIMITS.attempts.min, max: LIMITS.attempts.max, integer: true });
	const clients = num('clients', { label: 'Clients', min: LIMITS.clients.min, max: LIMITS.clients.max, integer: true });
	const seed = num('seed', { label: 'Seed', min: LIMITS.seed.min, max: LIMITS.seed.max, integer: true });
	const window = num('window', { label: 'Window', min: LIMITS.window.min, max: LIMITS.window.max });
	if (!errors.some((e) => e.field === 'cap' || e.field === 'base') && cap < base) {
		errors.push({ field: 'cap', message: 'Cap must be at least the base delay.' });
	}
	if (errors.length) return failure(errors);
	const warnings: string[] = [];
	if (FIXED_FORMULA.includes(strategy)) warnings.push(`${STRATEGY_LABEL[strategy]} uses its own formula; base, cap and multiplier do not apply.`);
	return success({ strategy, base, cap, mult, attempts, clients, seed, window }, warnings);
}

/**
 * Share-link values (§12.6): each one is validated on its own, then together; anything invalid is
 * dropped (it falls back to the default) and its key is reported so the page can say so.
 */
export function sanitizeShared(state: Record<string, string>): { raw: RawInput; dropped: string[] } {
	const raw: RawInput = {};
	const dropped: string[] = [];
	for (const key of HASH_KEYS) {
		const v = state[key];
		if (v === undefined) continue;
		// base and cap are checked against each other afterwards, not against the other's default.
		const other = key === 'base' ? { cap: String(LIMITS.cap.max) } : key === 'cap' ? { base: String(LIMITS.base.min) } : {};
		if (parseInput({ [key]: v, ...other }).ok) raw[key] = v;
		else dropped.push(key);
	}
	if (!parseInput(raw).ok) {
		delete raw.cap;
		if (!dropped.includes('cap')) dropped.push('cap');
		if (!parseInput(raw).ok) {
			delete raw.base;
			if (!dropped.includes('base')) dropped.push('base');
		}
	}
	return { raw, dropped };
}

/**
 * mulberry32: a small 32-bit seeded PRNG (public domain, Tommy Ettinger). Returns floats in [0, 1).
 * Not cryptographic; used only so a simulation can be replayed from its seed.
 */
export function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** random_between(lo, hi) from the AWS post: uniform in [lo, hi). */
const between = (rand: () => number, lo: number, hi: number) => lo + rand() * (hi - lo);

/** min(cap, base · mult^attempt), the capped exponential term ("temp" in the post). */
export function capped(s: Settings, attempt: number): number {
	return Math.min(s.cap, s.base * s.mult ** attempt);
}

export interface Range {
	min: number;
	/** Closed-form expected delay; null where none exists (decorrelated jitter with a cap). */
	expected: number | null;
	max: number;
}

/** Theoretical delay range before retry `attempt` (0 = first retry). */
export function delayRange(s: Settings, attempt: number): Range {
	const t = capped(s, attempt);
	switch (s.strategy) {
		case 'constant':
			return { min: s.base, expected: s.base, max: s.base };
		case 'linear': {
			const d = Math.min(s.cap, s.base * (attempt + 1));
			return { min: d, expected: d, max: d };
		}
		case 'exponential':
			return { min: t, expected: t, max: t };
		case 'full':
			return { min: 0, expected: t / 2, max: t };
		case 'equal':
			return { min: t / 2, expected: (3 * t) / 4, max: t };
		case 'decorrelated':
			// sleep_0 ∈ [base, 3·base]; each step can at most triple the previous upper bound.
			return { min: s.base, expected: null, max: Math.min(s.cap, s.base * 3 ** (attempt + 1)) };
		case 'sidekiq': {
			// count = attempt; delay = count**4 + 15 + rand(10 * (count + 1)) (Sidekiq 8.x).
			const b = attempt ** 4 + 15;
			const j = 10 * (attempt + 1) - 1;
			return { min: b, expected: b + j / 2, max: b + j };
		}
		case 'activejob': {
			// executions = attempt + 1; delay = e**4 + 2 + rand * e**4 * jitter.
			const e4 = (attempt + 1) ** 4;
			return { min: e4 + 2, expected: e4 + 2 + (e4 * ACTIVE_JOB_JITTER) / 2, max: e4 + 2 + e4 * ACTIVE_JOB_JITTER };
		}
	}
}

/** One sampled delay. `prev` is the previous sleep (decorrelated jitter only). */
export function sampleDelay(s: Settings, attempt: number, prev: number, rand: () => number): number {
	switch (s.strategy) {
		case 'full':
			return between(rand, 0, capped(s, attempt));
		case 'equal': {
			const temp = capped(s, attempt);
			return temp / 2 + between(rand, 0, temp / 2);
		}
		case 'decorrelated':
			return Math.min(s.cap, between(rand, s.base, prev * 3));
		case 'sidekiq':
			// Ruby rand(n) with an Integer n returns an Integer in 0...n.
			return attempt ** 4 + 15 + Math.floor(rand() * 10 * (attempt + 1));
		case 'activejob': {
			const e4 = (attempt + 1) ** 4;
			return e4 + 2 + rand() * e4 * ACTIVE_JOB_JITTER;
		}
		default:
			return delayRange(s, attempt).min;
	}
}

export interface AttemptStats extends Range {
	attempt: number;
	sampledMin: number;
	sampledMean: number;
	sampledMax: number;
}

export interface Bin {
	from: number;
	to: number;
	count: number;
}

export interface Simulation {
	settings: Settings;
	perAttempt: AttemptStats[];
	/** Delays for the first few clients (for the chart), [client][attempt]. */
	sample: number[][];
	/** Retry arrival times (seconds after the shared failure), sorted. */
	arrivals: Float64Array;
	bins: Bin[];
	peak: { count: number; start: number };
	/** Peak for the same settings with the randomness removed (every client identical). */
	peakNoJitter: number;
	/** Mean time until the last retry fires, over all clients. */
	meanFinish: number;
	lastArrival: number;
}

export const SAMPLE_CLIENTS = 20;
export const BIN_COUNT = 20;

/** Max number of sorted times inside any half-open window [t, t + w). */
export function peakInWindow(sorted: ArrayLike<number>, w: number): { count: number; start: number } {
	let best = 0;
	let start = 0;
	let lo = 0;
	for (let hi = 0; hi < sorted.length; hi++) {
		while (sorted[hi] - sorted[lo] >= w) lo++;
		if (hi - lo + 1 > best) {
			best = hi - lo + 1;
			start = sorted[lo];
		}
	}
	return { count: best, start };
}

function histogram(sorted: Float64Array, bins: number): Bin[] {
	if (sorted.length === 0) return [];
	const last = sorted[sorted.length - 1];
	const width = last > 0 ? last / bins : 1;
	const out: Bin[] = Array.from({ length: bins }, (_, i) => ({ from: i * width, to: (i + 1) * width, count: 0 }));
	for (const t of sorted) out[Math.min(bins - 1, Math.floor(t / width))].count++;
	return out;
}

/** The delay every client would take with the randomness removed (the lower edge for jitter). */
function noJitterDelay(s: Settings, attempt: number): number {
	if (s.strategy === 'full' || s.strategy === 'equal' || s.strategy === 'decorrelated') return capped(s, attempt);
	return delayRange(s, attempt).min;
}

/** Simulate `clients` clients that all fail at t = 0 and retry `attempts` times. */
export function simulate(s: Settings): Simulation {
	const rand = mulberry32(s.seed);
	const n = s.attempts;
	const arrivals = new Float64Array(s.clients * n);
	const sums = new Float64Array(n);
	const mins = new Float64Array(n).fill(Infinity);
	const maxs = new Float64Array(n).fill(-Infinity);
	const sample: number[][] = [];
	let finishSum = 0;
	let k = 0;
	for (let c = 0; c < s.clients; c++) {
		let t = 0;
		let prev = s.base;
		const row: number[] = [];
		for (let a = 0; a < n; a++) {
			const d = sampleDelay(s, a, prev, rand);
			prev = d;
			t += d;
			arrivals[k++] = t;
			sums[a] += d;
			if (d < mins[a]) mins[a] = d;
			if (d > maxs[a]) maxs[a] = d;
			if (c < SAMPLE_CLIENTS) row.push(d);
		}
		finishSum += t;
		if (c < SAMPLE_CLIENTS) sample.push(row);
	}
	arrivals.sort();
	const perAttempt: AttemptStats[] = [];
	for (let a = 0; a < n; a++) {
		perAttempt.push({ attempt: a, ...delayRange(s, a), sampledMin: mins[a], sampledMean: sums[a] / s.clients, sampledMax: maxs[a] });
	}
	// Without jitter every client follows one schedule, so the peak is clients × the busiest window of it.
	const one: number[] = [];
	let t = 0;
	for (let a = 0; a < n; a++) one.push((t += noJitterDelay(s, a)));
	const peakNoJitter = peakInWindow(one, s.window).count * s.clients;
	return {
		settings: s,
		perAttempt,
		sample,
		arrivals,
		bins: histogram(arrivals, BIN_COUNT),
		peak: peakInWindow(arrivals, s.window),
		peakNoJitter,
		meanFinish: finishSum / s.clients,
		lastArrival: arrivals.length ? arrivals[arrivals.length - 1] : 0,
	};
}

/** Expected delay per attempt for every strategy, for the comparison table. Decorrelated uses the simulated mean. */
export function compareStrategies(s: Settings): { strategy: Strategy; delays: number[]; simulated: boolean }[] {
	return STRATEGIES.map((strategy) => {
		const t = { ...s, strategy };
		if (strategy === 'decorrelated') return { strategy, delays: simulate(t).perAttempt.map((p) => p.sampledMean), simulated: true };
		return { strategy, delays: Array.from({ length: s.attempts }, (_, a) => delayRange(t, a).expected as number), simulated: false };
	});
}

/** Ruby literal for a seconds value: 1 → "1", 0.5 → "0.5". */
export function rubyNum(n: number): string {
	return Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(12)));
}

/** Sidekiq and Active Job snippets for the strategy. */
export function rubySnippet(s: Settings): string {
	const base = rubyNum(s.base);
	const cap = rubyNum(s.cap);
	const mult = rubyNum(s.mult);
	const retries = s.attempts;
	const head = ['# Sidekiq', 'class ExampleJob', '  include Sidekiq::Job', `  sidekiq_options retry: ${retries}`];
	const aj = (wait: string[]): string[] => ['', '# Active Job', 'class ExampleJob < ApplicationJob', ...wait, 'end'];
	const sidekiqIn = (comment: string[], body: string[]): string[] => [
		...head,
		'',
		...comment.map((c) => `  # ${c}`),
		'  # Sidekiq keeps whole seconds and treats 0 as "use the default formula", so round up to 1 s or more.',
		'  # Sidekiq also adds its own jitter, rand(10 * (count + 1)) in 8.x, on top of this value.',
		'  sidekiq_retry_in do |count, _exception, _jobhash|',
		...body.map((b) => `    ${b}`),
		'  end',
		'end',
	];
	const ajProc = (body: string[]): string[] =>
		aj([
			'  # A proc wait gets the execution count (1 on the first failure); Active Job adds no jitter to it.',
			`  retry_on TransientError, attempts: ${retries + 1}, wait: ->(executions) {`,
			...body.map((b) => `    ${b}`),
			'  }',
		]);
	const ceilingFor = (v: string) => `ceiling = [${cap}, ${base} * ${mult}**${v}].min`;
	switch (s.strategy) {
		case 'constant':
			return [
				...sidekiqIn(['Constant delay.'], [`[${base}.ceil, 1].max`]),
				...aj([`  retry_on TransientError, attempts: ${retries + 1}, wait: ${base}.seconds, jitter: 0.0`]),
			].join('\n');
		case 'linear':
			return [
				...sidekiqIn(['Linear: base × (attempt + 1), capped.'], [`[[${cap}, ${base} * (count + 1)].min.ceil, 1].max`]),
				...ajProc([`[${cap}, ${base} * executions].min`]),
			].join('\n');
		case 'exponential':
			return [
				...sidekiqIn(['Capped exponential, no jitter: min(cap, base * mult**attempt).'], [`[[${cap}, ${base} * ${mult}**count].min.ceil, 1].max`]),
				...ajProc([`[${cap}, ${base} * ${mult}**(executions - 1)].min`]),
			].join('\n');
		case 'equal':
			return [
				...sidekiqIn(['Equal jitter: temp / 2 + random_between(0, temp / 2).'], [ceilingFor('count').replace('ceiling', 'temp'), '[(temp / 2.0 + rand * temp / 2.0).ceil, 1].max']),
				...ajProc([ceilingFor('(executions - 1)').replace('ceiling', 'temp'), 'temp / 2.0 + rand * temp / 2.0']),
			].join('\n');
		case 'full':
		case 'decorrelated': {
			const note =
				s.strategy === 'decorrelated'
					? ['Decorrelated jitter needs the previous sleep, and neither hook passes it in.', 'This is full jitter, the closest stateless form: random_between(0, min(cap, base * mult**attempt)).']
					: ['Full jitter: random_between(0, min(cap, base * mult**attempt)).'];
			return [
				...sidekiqIn(note, [ceilingFor('count'), '[(rand * ceiling).ceil, 1].max']),
				...ajProc([ceilingFor('(executions - 1)'), 'rand * ceiling']),
			].join('\n');
		}
		case 'sidekiq':
			return [...head, '  # No sidekiq_retry_in: Sidekiq uses count**4 + 15 + rand(10 * (count + 1)).', 'end'].join('\n');
		case 'activejob':
			return aj([
				'  # executions**4 + 2, plus up to 15% jitter (config.active_job.retry_jitter, load_defaults 6.1+).',
				`  retry_on TransientError, attempts: ${retries + 1}, wait: :polynomially_longer`,
			])
				.slice(1)
				.join('\n');
	}
}

export type Verdict = 'synchronized' | 'bunched' | 'spread' | 'single';

export interface Report {
	sim: Simulation;
	verdictKind: Verdict;
	cta: boolean;
	tone: 'ok' | 'risk';
	verdictWord: string;
	verdict: string;
	snippet: string;
	plainText: string;
}

const secs = (n: number) => `${formatNumber(n, n < 10 ? 2 : 1)} s`;

/**
 * Verdict and CTA (§13.5): the CTA shows when retries still pile up — every client retries at the
 * same instants (no randomness), or the busiest window holds as many retries as it would without
 * the randomness (the jitter is too small, or near-zero full-jitter waits bunch the first retries).
 */
export function buildReport(s: Settings, warnings: string[] = []): Report {
	const sim = simulate(s);
	const w = secs(s.window);
	const peak = formatNumber(sim.peak.count, 0);
	const total = formatNumber(sim.arrivals.length, 0);
	let kind: Verdict;
	let verdict: string;
	if (s.clients === 1) {
		kind = 'single';
		verdict = `One client has no one to collide with. Its last retry fires after ${secs(sim.lastArrival)}.`;
	} else if (DETERMINISTIC.includes(s.strategy)) {
		kind = 'synchronized';
		verdict = `All ${formatNumber(s.clients, 0)} clients retry at the same instants: ${peak} retries land in one ${w} window, so every retry wave reaches the recovering service at once.`;
	} else if (sim.peak.count >= sim.peakNoJitter) {
		kind = 'bunched';
		verdict = `The busiest ${w} window holds ${peak} of ${total} retries, no fewer than the ${formatNumber(sim.peakNoJitter, 0)} without the randomness. The jitter is too small at these delays to separate the clients, or very short waits bunch the first retries together.`;
	} else {
		kind = 'spread';
		verdict = `Retries spread out: the busiest ${w} window holds ${peak} of ${total} retries, against ${formatNumber(sim.peakNoJitter, 0)} without the randomness.`;
	}
	const cta = kind === 'synchronized' || kind === 'bunched';
	const snippet = rubySnippet(s);
	const lines = [
		`${STRATEGY_LABEL[s.strategy]}: ${s.clients} clients × ${s.attempts} retries, base ${secs(s.base)}, cap ${secs(s.cap)}, multiplier ${rubyNum(s.mult)}, seed ${s.seed}`,
		verdict,
		...warnings,
		'',
		['Retry', 'Min (s)', 'Expected (s)', 'Max (s)', 'Simulated mean (s)'].join('\t'),
		...sim.perAttempt.map((p) =>
			[String(p.attempt + 1), formatNumber(p.min, 3), p.expected === null ? 'n/a' : formatNumber(p.expected, 3), formatNumber(p.max, 3), formatNumber(p.sampledMean, 3)].join('\t'),
		),
		'',
		snippet,
	];
	return {
		sim,
		verdictKind: kind,
		cta,
		tone: cta ? 'risk' : 'ok',
		verdictWord: { synchronized: 'Synchronized', bunched: 'Bunched', spread: 'Spread', single: 'One client' }[kind],
		verdict,
		snippet,
		plainText: lines.join('\n'),
	};
}

export function toHashState(s: Settings): Record<string, string | number> {
	return { strategy: s.strategy, base: s.base, cap: s.cap, mult: s.mult, attempts: s.attempts, clients: s.clients, seed: s.seed, window: s.window };
}
