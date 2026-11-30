// Sidekiq concurrency and memory planner (TOOLS_ROADMAP.md §7 #4). Pure functions only.
//
// Model (stated on the page):
//  - Memory per process = baseline RSS + concurrency × extra memory per busy thread.
//  - Usable memory = container limit × (1 − headroom).
//  - Processes per container: 1 for a plain `sidekiq` command. With several processes
//    (Sidekiq Enterprise sidekiqswarm, or a process manager), one per whole CPU, no more
//    than memory allows: min(floor(cpus), floor(usable / perProcess)). Ruby's GVL lets one
//    process run Ruby on at most one core at a time.
//  - Database connections: each process needs an Active Record pool of at least its
//    concurrency; total = containers × processes × concurrency.
//
// Sources (verified 2026-11-30):
//  - github.com/sidekiq/sidekiq/wiki/Advanced-Options: default concurrency 5 threads per
//    process; "I don't recommend setting concurrency higher than 50"; set the database
//    pool equal to the number of threads.
//  - github.com/sidekiq/sidekiq/wiki/Memory: on Linux, glibc "clashes very badly with Ruby's
//    multithreading and bloats quickly"; set MALLOC_ARENA_MAX=2, or switch to jemalloc.
//  - github.com/sidekiq/sidekiq/wiki/Ent-Multi-Process: sidekiqswarm (Sidekiq Enterprise),
//    SIDEKIQ_COUNT defaults to the number of cores, SIDEKIQ_MAXMEM_MB restarts a child above
//    that RSS.

import { collect, parseNumberField, type FieldResult, type Result } from '../_shared/validate.ts';

export const SIDEKIQ_DEFAULT_CONCURRENCY = 5;
export const SIDEKIQ_MAX_RECOMMENDED = 50;
export const TIGHT_RATIO = 0.85;

export type Verdict = 'OK' | 'Tight' | 'Risk';

export interface RawInput {
	memLimit: string;
	cpus: string;
	baseline: string;
	perThread: string;
	concurrency: string;
	headroom: string;
	containers: string;
	multi: string; // 'true' | 'false'
}

export interface Inputs {
	memLimit: number;
	cpus: number;
	baseline: number;
	perThread: number;
	concurrency: number;
	headroom: number;
	containers: number;
	multi: boolean;
}

/** Example starting values, not measurements: the page asks for your own. */
export const DEFAULTS: RawInput = {
	memLimit: '2048',
	cpus: '2',
	baseline: '350',
	perThread: '15',
	concurrency: '10',
	headroom: '20',
	containers: '3',
	multi: 'false',
};

export const HASH_KEYS = ['memLimit', 'cpus', 'baseline', 'perThread', 'concurrency', 'headroom', 'containers', 'multi'] as const;

const num = (raw: string, field: string, label: string, min: number, max: number, integer = false) =>
	parseNumberField(raw, { field, label, min, max, integer }) as FieldResult<number>;

export function parseInput(raw: RawInput): Result<Inputs> {
	const multi: FieldResult<boolean> =
		raw.multi === 'true' || raw.multi === 'false'
			? { ok: true, value: raw.multi === 'true' }
			: { ok: false, error: { field: 'multi', message: 'Process mode must be true or false.' } };
	const r = collect<Inputs>({
		memLimit: num(raw.memLimit, 'memLimit', 'Container memory limit (MB)', 128, 1048576),
		cpus: num(raw.cpus, 'cpus', 'CPUs', 0.1, 256),
		baseline: num(raw.baseline, 'baseline', 'Baseline memory per process (MB)', 50, 65536),
		perThread: num(raw.perThread, 'perThread', 'Memory per busy thread (MB)', 0, 4096),
		concurrency: num(raw.concurrency, 'concurrency', 'Concurrency', 1, 1000, true),
		headroom: num(raw.headroom, 'headroom', 'Headroom (%)', 0, 50),
		containers: num(raw.containers, 'containers', 'Containers', 1, 10000, true),
		multi,
	});
	if (!r.ok) return r;
	const warnings: string[] = [];
	if (r.value.concurrency > SIDEKIQ_MAX_RECOMMENDED) {
		warnings.push(`Concurrency above ${SIDEKIQ_MAX_RECOMMENDED}: Sidekiq's own documentation recommends staying at or below ${SIDEKIQ_MAX_RECOMMENDED} threads per process.`);
	}
	return { ok: true, value: r.value, warnings };
}

/** Keep only share-link values that validate on their own; the rest fall back to the defaults. */
export function sanitizeShared(state: Record<string, string>): { raw: Partial<RawInput>; dropped: string[] } {
	const raw: Partial<RawInput> = {};
	const dropped: string[] = [];
	for (const key of HASH_KEYS) {
		const v = state[key];
		if (v === undefined) continue;
		if (parseInput({ ...DEFAULTS, [key]: v }).ok) raw[key] = v;
		else dropped.push(key);
	}
	return { raw, dropped };
}

export interface Plan {
	usableMB: number;
	perProcessMB: number;
	byMemory: number;
	byCpu: number;
	processes: number;
	memUsedMB: number;
	memRatio: number;
	/** Memory used above the hard container limit (not just the headroom line). */
	overLimit: boolean;
	memVerdict: Verdict;
	/** Most threads per process that fit in usable memory at this process count; null when threads cost no memory. */
	maxThreads: number | null;
	/** Cores that can run Ruby at once: min(processes, cpus). */
	rubyCores: number;
	idleCores: number;
	memoryBound: boolean;
	threadsPerContainer: number;
	totalThreads: number;
	poolPerProcess: number;
	dbConnections: number;
	state: Verdict;
	cta: boolean;
}

export function plan(i: Inputs): Plan {
	const usableMB = (i.memLimit * (100 - i.headroom)) / 100;
	const perProcessMB = i.baseline + i.concurrency * i.perThread;
	const byMemory = Math.floor(usableMB / perProcessMB + 1e-9);
	const byCpu = Math.max(1, Math.floor(i.cpus + 1e-9));
	const processes = i.multi ? Math.max(1, Math.min(byCpu, byMemory)) : 1;
	const memUsedMB = processes * perProcessMB;
	const memRatio = memUsedMB / usableMB;
	const overLimit = memUsedMB > i.memLimit;
	const memVerdict: Verdict = memUsedMB > usableMB ? 'Risk' : memUsedMB > TIGHT_RATIO * usableMB ? 'Tight' : 'OK';
	const maxThreads = i.perThread > 0 ? Math.max(0, Math.floor((usableMB / processes - i.baseline) / i.perThread + 1e-9)) : null;
	const rubyCores = Math.min(processes, i.cpus);
	const idleCores = Math.max(0, i.cpus - processes);
	const memoryBound = i.multi && byMemory < byCpu;
	const threadsPerContainer = processes * i.concurrency;
	const totalThreads = threadsPerContainer * i.containers;
	const poolPerProcess = i.concurrency;
	const dbConnections = totalThreads;
	const cta = memVerdict !== 'OK' || memoryBound || i.concurrency > SIDEKIQ_MAX_RECOMMENDED;
	const state: Verdict = memVerdict === 'Risk' ? 'Risk' : cta ? 'Tight' : 'OK';
	return {
		usableMB,
		perProcessMB,
		byMemory,
		byCpu,
		processes,
		memUsedMB,
		memRatio,
		overLimit,
		memVerdict,
		maxThreads,
		rubyCores,
		idleCores,
		memoryBound,
		threadsPerContainer,
		totalThreads,
		poolPerProcess,
		dbConnections,
		state,
		cta,
	};
}

const n0 = (x: number) => x.toLocaleString('en-US', { maximumFractionDigits: 0 });
const n2 = (x: number) => x.toLocaleString('en-US', { maximumFractionDigits: 2 });
const s = (n: number, word: string) => `${n0(n)} ${word}${n === 1 ? '' : word.endsWith('s') ? 'es' : 's'}`;

/** One-line headline for the verdict strip. */
export function headline(i: Inputs, p: Plan): string {
	if (p.overLimit) return `${s(p.processes, 'process')} need ${n0(p.memUsedMB)} MB, above the ${n0(i.memLimit)} MB container limit. Expect the container to be killed for memory.`;
	if (p.memVerdict === 'Risk') return `${s(p.processes, 'process')} need ${n0(p.memUsedMB)} MB, more than the ${n0(p.usableMB)} MB left after headroom.`;
	if (p.memVerdict === 'Tight') return `Memory is tight: ${n0(p.memUsedMB)} of ${n0(p.usableMB)} MB usable (${n0(p.memRatio * 100)}%).`;
	if (p.memoryBound) return `Memory fits ${s(p.byMemory, 'process')}, so ${s(p.idleCores, 'core')} of ${n2(i.cpus)} cannot run Ruby.`;
	return `${s(p.processes, 'process')} × ${n0(i.concurrency)} threads fit in memory: ${n0(p.memUsedMB)} of ${n0(p.usableMB)} MB usable (${n0(p.memRatio * 100)}%).`;
}

/** Plain-language reasons, one sentence each. */
export function explain(i: Inputs, p: Plan): string[] {
	const out: string[] = [];
	out.push(`Each process needs ${n0(i.baseline)} MB at rest plus ${n2(i.perThread)} MB for each of its ${n0(i.concurrency)} threads: ${n0(p.perProcessMB)} MB.`);
	if (i.multi) {
		out.push(
			p.memoryBound
				? `Memory is the limit: ${n0(p.usableMB)} MB usable fits ${s(p.byMemory, 'process')}, fewer than the ${n0(p.byCpu)} whole CPUs.`
				: `CPU is the limit: one process per whole CPU (${n0(p.byCpu)}); memory would allow ${n0(p.byMemory)}.`,
		);
	} else if (i.cpus >= 2) {
		out.push(`A single Sidekiq process runs Ruby on one core at a time (the GVL), so about ${n2(p.idleCores)} of ${n2(i.cpus)} CPUs stay idle for Ruby work. Run more processes, or give the container one CPU.`);
	}
	if (i.cpus < 1) out.push(`The container gets ${n2(i.cpus)} of a CPU, less than the one core a busy process can use, so CPU-bound jobs are throttled.`);
	if (p.maxThreads !== null) {
		out.push(
			p.maxThreads >= 1
				? `At ${s(p.processes, 'process')}, memory allows up to ${n0(p.maxThreads)} threads per process. More threads only help while jobs wait on I/O.`
				: `At ${s(p.processes, 'process')}, the baseline alone leaves no memory for threads.`,
		);
	}
	out.push(`Database: each process needs a pool of at least ${n0(p.poolPerProcess)}, so ${n0(i.containers)} container${i.containers === 1 ? '' : 's'} hold up to ${n0(p.dbConnections)} connections.`);
	return out;
}

/** Shell, database.yml and (for several processes) sidekiqswarm settings. */
export function renderConfig(i: Inputs, p: Plan): string {
	const lines = [
		'# Container environment',
		`RAILS_MAX_THREADS=${i.concurrency}        # Sidekiq concurrency and the pool below`,
		'MALLOC_ARENA_MAX=2          # Sidekiq Memory wiki: limits glibc arena bloat (or use jemalloc)',
	];
	if (i.multi) {
		lines.push(`SIDEKIQ_COUNT=${p.processes}             # sidekiqswarm children (Sidekiq Enterprise)`);
		lines.push(`SIDEKIQ_MAXMEM_MB=${Math.floor(p.usableMB / p.processes)}      # restart a child above its share of usable memory`);
		lines.push('', '# Start', 'bundle exec sidekiqswarm');
	} else {
		lines.push('', '# Start', `bundle exec sidekiq -c ${i.concurrency}`);
	}
	lines.push(
		'',
		'# config/database.yml',
		'production:',
		`  pool: <%= ENV.fetch("RAILS_MAX_THREADS") { ${i.concurrency} } %>   # at least the Sidekiq concurrency`,
	);
	return lines.join('\n');
}

export function toHashState(i: Inputs): Record<string, string | number | boolean> {
	return {
		memLimit: i.memLimit,
		cpus: i.cpus,
		baseline: i.baseline,
		perThread: i.perThread,
		concurrency: i.concurrency,
		headroom: i.headroom,
		containers: i.containers,
		multi: i.multi,
	};
}

export function plainText(i: Inputs, p: Plan, warnings: string[] = []): string {
	return [
		`Sidekiq: ${s(p.processes, 'process')} × ${i.concurrency} threads per container, ${i.containers} container${i.containers === 1 ? '' : 's'}`,
		headline(i, p),
		...explain(i, p),
		...warnings,
		'',
		renderConfig(i, p),
	].join('\n');
}
