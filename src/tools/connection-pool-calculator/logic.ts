// Connection pool calculator v2 (TOOLS_ROADMAP.md §7 #10). Pure functions only (no DOM, no Date).
//
// Share-link / prefill keys (#v=1&key=value…, TOOLS_ROADMAP.md §12.6). Other tools may link here
// with any subset; every value is re-validated on load and invalid ones are dropped with a notice.
//   pumaWorkers         Puma processes per web host (workers; 1 in single mode)   1–256
//   pumaThreads         Puma threads per process                                   1–256
//   sidekiqProcesses    Sidekiq processes, total across all hosts                  0–1000
//   sidekiqConcurrency  Sidekiq concurrency (threads) per process                  1–1000
//   dbPool              pool currently set in config/database.yml                  1–10000
//   maxConnections      Postgres max_connections                                   1–262143
//   reserved            reserved_connections (PG 16+) plus other clients           0–262142
//   hosts               web hosts / containers, each running pumaWorkers           1–1000
//   pgbouncer           none | session | transaction
//   poolSize            PgBouncer default_pool_size (per instance)                 1–10000
//   maxClientConn       PgBouncer max_client_conn (per instance)                   1–1000000
//   bouncers            PgBouncer instances                                        1–1000
//   solidQueue          none | puma (Puma plugin, fork mode) | jobs (bin/jobs)
//   sqThreads           Solid Queue worker threads per worker process              1–256
//   sqProcesses         Solid Queue worker processes (per host for puma, total for jobs)  1–256
//
// Model (stated on the page):
//  - Per process: the pool must cover the threads in that process (v1 rule). Recommended pool =
//    threads + 2 for Puma and Sidekiq. Solid Queue workers need threads + 2 (the README asks for
//    threads ≤ pool − 2: polling and heartbeat use connections).
//  - Peak in use = every thread holding a connection at once (the v1 "peak connections").
//  - Usable Postgres slots = max_connections − superuser_reserved_connections (3 by default)
//    − reserved (reserved_connections in PG 16+, consoles, cron, monitoring).
//  - Without PgBouncer, Postgres sees the peak directly. Through PgBouncer, Rails connections are
//    PgBouncer clients (capped by max_client_conn) and Postgres sees at most
//    instances × default_pool_size server connections. Session mode pins one server connection per
//    open client, so it does not multiplex Rails' long-lived pool connections.
//
// With hosts = 1, no PgBouncer, no Solid Queue and reserved = 0 the results are identical to v1
// (regression test in logic.test.ts).

import { collect, parseChoice, parseNumberField, type FieldResult, type Result } from '../_shared/validate.ts';

/** Postgres superuser_reserved_connections default (PG 17 docs: "The default value is three connections"). */
export const SUPERUSER_RESERVED = 3;
/** Headroom added to Puma threads and Sidekiq concurrency for the recommended pool (v1). */
export const HEADROOM = 2;
/** Solid Queue: worker threads ≤ pool − 2 (polling and heartbeat), per its README. */
export const SOLID_QUEUE_EXTRA = 2;
/** v1 note threshold: peak above 80% of usable. */
export const NEAR_CEILING = 0.8;

export const PGBOUNCER_MODES = ['none', 'session', 'transaction'] as const;
export type PgBouncerMode = (typeof PGBOUNCER_MODES)[number];
export const SOLID_QUEUE_MODES = ['none', 'puma', 'jobs'] as const;
export type SolidQueueMode = (typeof SOLID_QUEUE_MODES)[number];
export type Verdict = 'OK' | 'Risk';

/** Raw text from the widget or a share link, before validation. */
export type PoolRaw = {
	pumaWorkers: string;
	pumaThreads: string;
	sidekiqProcesses: string;
	sidekiqConcurrency: string;
	dbPool: string;
	maxConnections: string;
	reserved: string;
	hosts: string;
	pgbouncer: string;
	poolSize: string;
	maxClientConn: string;
	bouncers: string;
	solidQueue: string;
	sqThreads: string;
	sqProcesses: string;
};

export type PoolInputs = {
	pumaWorkers: number;
	pumaThreads: number;
	sidekiqProcesses: number;
	sidekiqConcurrency: number;
	dbPool: number;
	maxConnections: number;
	reserved: number;
	hosts: number;
	pgbouncer: PgBouncerMode;
	poolSize: number;
	maxClientConn: number;
	bouncers: number;
	solidQueue: SolidQueueMode;
	sqThreads: number;
	sqProcesses: number;
};

// v1 defaults (pool 5 vs Sidekiq concurrency 10 deliberately opens on Risk: the most common real
// misconfiguration). PgBouncer values are PgBouncer's own defaults (default_pool_size 20,
// max_client_conn 100); Solid Queue's are its defaults (3 threads, 1 process).
export const DEFAULTS: PoolRaw = {
	pumaWorkers: '2',
	pumaThreads: '5',
	sidekiqProcesses: '1',
	sidekiqConcurrency: '10',
	dbPool: '5',
	maxConnections: '100',
	reserved: '0',
	hosts: '1',
	pgbouncer: 'none',
	poolSize: '20',
	maxClientConn: '100',
	bouncers: '1',
	solidQueue: 'none',
	sqThreads: '3',
	sqProcesses: '1',
};

export const SHARE_KEYS = [
	'pumaWorkers',
	'pumaThreads',
	'sidekiqProcesses',
	'sidekiqConcurrency',
	'dbPool',
	'maxConnections',
	'reserved',
	'hosts',
	'pgbouncer',
	'poolSize',
	'maxClientConn',
	'bouncers',
	'solidQueue',
	'sqThreads',
	'sqProcesses',
] as const;
export type ShareKey = (typeof SHARE_KEYS)[number];

const NUMBER_RULES: Record<Exclude<ShareKey, 'pgbouncer' | 'solidQueue'>, { label: string; min: number; max: number }> = {
	pumaWorkers: { label: 'Puma workers', min: 1, max: 256 },
	pumaThreads: { label: 'Puma threads', min: 1, max: 256 },
	sidekiqProcesses: { label: 'Sidekiq processes', min: 0, max: 1000 },
	sidekiqConcurrency: { label: 'Sidekiq concurrency', min: 1, max: 1000 },
	dbPool: { label: 'DB pool size', min: 1, max: 10000 },
	maxConnections: { label: 'Postgres max_connections', min: 1, max: 262143 },
	reserved: { label: 'Other reserved connections', min: 0, max: 262142 },
	hosts: { label: 'Web hosts', min: 1, max: 1000 },
	poolSize: { label: 'default_pool_size', min: 1, max: 10000 },
	maxClientConn: { label: 'max_client_conn', min: 1, max: 1000000 },
	bouncers: { label: 'PgBouncer instances', min: 1, max: 1000 },
	sqThreads: { label: 'Solid Queue threads', min: 1, max: 256 },
	sqProcesses: { label: 'Solid Queue processes', min: 1, max: 256 },
};

const num = (raw: PoolRaw, key: keyof typeof NUMBER_RULES): FieldResult<number> =>
	parseNumberField(raw[key], { field: key, integer: true, ...NUMBER_RULES[key] }) as FieldResult<number>;
const fixed = (value: number): FieldResult<number> => ({ ok: true, value });

export function parseInputs(raw: PoolRaw): Result<PoolInputs> {
	const pgbouncer = parseChoice(raw.pgbouncer, PGBOUNCER_MODES, 'pgbouncer', 'PgBouncer mode');
	const solidQueue = parseChoice(raw.solidQueue, SOLID_QUEUE_MODES, 'solidQueue', 'Solid Queue');
	const bouncerOn = pgbouncer.ok && pgbouncer.value !== 'none';
	const sqOn = solidQueue.ok && solidQueue.value !== 'none';
	// Hidden fields (feature off) are not validated; they take their defaults.
	const when = (on: boolean, key: keyof typeof NUMBER_RULES) => (on ? num(raw, key) : fixed(Number(DEFAULTS[key])));
	const r = collect<PoolInputs>({
		pumaWorkers: num(raw, 'pumaWorkers'),
		pumaThreads: num(raw, 'pumaThreads'),
		sidekiqProcesses: num(raw, 'sidekiqProcesses'),
		sidekiqConcurrency: num(raw, 'sidekiqConcurrency'),
		dbPool: num(raw, 'dbPool'),
		maxConnections: num(raw, 'maxConnections'),
		reserved: num(raw, 'reserved'),
		hosts: num(raw, 'hosts'),
		pgbouncer: pgbouncer as FieldResult<PgBouncerMode>,
		poolSize: when(bouncerOn, 'poolSize'),
		maxClientConn: when(bouncerOn, 'maxClientConn'),
		bouncers: when(bouncerOn, 'bouncers'),
		solidQueue: solidQueue as FieldResult<SolidQueueMode>,
		sqThreads: when(sqOn, 'sqThreads'),
		sqProcesses: when(sqOn, 'sqProcesses'),
	});
	if (!r.ok) return r;
	const i = r.value;
	if (SUPERUSER_RESERVED + i.reserved >= i.maxConnections && i.reserved > 0) {
		return {
			ok: false,
			errors: [{ field: 'reserved', message: `Other reserved connections must leave at least one slot: below ${i.maxConnections - SUPERUSER_RESERVED}.` }],
		};
	}
	return r;
}

/** Keep only the share-link values that validate on their own; everything else keeps its default. */
export function sanitizeShared(state: Record<string, string>): Partial<PoolRaw> {
	const out: Partial<PoolRaw> = {};
	// Turn both features on while checking so their fields are validated too.
	const base: PoolRaw = { ...DEFAULTS, pgbouncer: 'transaction', solidQueue: 'jobs' };
	// Keys are checked in SHARE_KEYS order against the values kept so far, so `reserved` is checked
	// against a shared maxConnections (it must leave at least one slot).
	for (const key of SHARE_KEYS) {
		const v = state[key];
		if (v === undefined) continue;
		if (parseInputs({ ...base, ...out, pgbouncer: base.pgbouncer, solidQueue: base.solidQueue, [key]: v }).ok) out[key] = v.trim();
	}
	return out;
}

/** Values for the share link. Fields of a feature that is off are left out. */
export function shareState(i: PoolInputs): Record<string, string | number> {
	const s: Record<string, string | number> = {
		pumaWorkers: i.pumaWorkers,
		pumaThreads: i.pumaThreads,
		sidekiqProcesses: i.sidekiqProcesses,
		sidekiqConcurrency: i.sidekiqConcurrency,
		dbPool: i.dbPool,
		maxConnections: i.maxConnections,
		reserved: i.reserved,
		hosts: i.hosts,
		pgbouncer: i.pgbouncer,
		solidQueue: i.solidQueue,
	};
	if (i.pgbouncer !== 'none') Object.assign(s, { poolSize: i.poolSize, maxClientConn: i.maxClientConn, bouncers: i.bouncers });
	if (i.solidQueue !== 'none') Object.assign(s, { sqThreads: i.sqThreads, sqProcesses: i.sqProcesses });
	return s;
}

export interface Layer {
	id: 'web' | 'sidekiq' | 'solidQueue';
	label: string;
	processes: number;
	/** Threads (Solid Queue: worker threads + 2) holding a connection at peak, per process. */
	perProcess: number;
	recommendedPool: number;
	peak: number;
	/** Connections if every process opened its full recommended pool. */
	fullPools: number;
}

export interface PoolCalc {
	webPool: number;
	workerPool: number;
	sqPool: number;
	recommendedPool: number;
	layers: Layer[];
	/** Peak connections from Rails: every thread holding one (v1 totalPeak). */
	totalPeak: number;
	/** Rails connections if every pool is full at its recommended size. */
	totalFullPools: number;
	/** Per web host: Puma workers × threads (+ Solid Queue in Puma). */
	perHost: number;
	usable: number;
	/** Connections Postgres sees at peak (direct: totalPeak; PgBouncer: min(peak, server cap)). */
	postgresPeak: number;
	/** PgBouncer: instances × default_pool_size. 0 without PgBouncer. */
	serverCap: number;
	/** PgBouncer: client connections per instance at peak / with full pools. */
	clientsPerBouncer: number;
	fullClientsPerBouncer: number;
	suggestedMaxClientConn: number;
	problems: string[];
	notes: string[];
	caveats: string[];
	verdict: Verdict;
	cta: boolean;
}

const pct = (a: number, b: number) => Math.round((a / b) * 100);

export function calculate(i: PoolInputs): PoolCalc {
	const sidekiqOn = i.sidekiqProcesses > 0;
	const webPool = i.pumaThreads + HEADROOM;
	const workerPool = i.sidekiqConcurrency + HEADROOM;
	const sqPool = i.sqThreads + SOLID_QUEUE_EXTRA;
	const sq = i.solidQueue;
	const recommendedPool = Math.max(webPool, sidekiqOn ? workerPool : 0, sq !== 'none' ? sqPool : 0);

	const webProcesses = i.hosts * i.pumaWorkers;
	const sqProcesses = sq === 'puma' ? i.hosts * i.sqProcesses : sq === 'jobs' ? i.sqProcesses : 0;
	const layers: Layer[] = [
		{ id: 'web', label: 'Puma (web)', processes: webProcesses, perProcess: i.pumaThreads, recommendedPool: webPool, peak: webProcesses * i.pumaThreads, fullPools: webProcesses * webPool },
	];
	if (sidekiqOn) {
		layers.push({ id: 'sidekiq', label: 'Sidekiq', processes: i.sidekiqProcesses, perProcess: i.sidekiqConcurrency, recommendedPool: workerPool, peak: i.sidekiqProcesses * i.sidekiqConcurrency, fullPools: i.sidekiqProcesses * workerPool });
	}
	if (sq !== 'none') {
		layers.push({ id: 'solidQueue', label: sq === 'puma' ? 'Solid Queue (Puma plugin)' : 'Solid Queue (bin/jobs)', processes: sqProcesses, perProcess: sqPool, recommendedPool: sqPool, peak: sqProcesses * sqPool, fullPools: sqProcesses * sqPool });
	}
	// Worst case: every thread in every process holds a connection.
	const totalPeak = layers.reduce((s, l) => s + l.peak, 0);
	const totalFullPools = layers.reduce((s, l) => s + l.fullPools, 0);
	const perHost = i.pumaWorkers * i.pumaThreads + (sq === 'puma' ? i.sqProcesses * sqPool : 0);
	const usable = Math.max(i.maxConnections - SUPERUSER_RESERVED - i.reserved, 0);

	const bouncer = i.pgbouncer !== 'none';
	const serverCap = bouncer ? i.bouncers * i.poolSize : 0;
	const clientsPerBouncer = bouncer ? Math.ceil(totalPeak / i.bouncers) : 0;
	const fullClientsPerBouncer = bouncer ? Math.ceil(totalFullPools / i.bouncers) : 0;
	const postgresPeak = bouncer ? Math.min(totalPeak, serverCap) : totalPeak;
	const suggestedMaxClientConn = bouncer ? fullClientsPerBouncer : 0;

	const reservedText = i.reserved > 0 ? `${SUPERUSER_RESERVED} superuser − ${i.reserved} reserved` : `${SUPERUSER_RESERVED} reserved`;
	const problems: string[] = [];
	const notes: string[] = [];
	const caveats: string[] = [];

	// Per process (v1 messages, unchanged).
	if (i.dbPool < i.pumaThreads)
		problems.push(`Web pool (${i.dbPool}) is smaller than Puma threads (${i.pumaThreads}) — web requests will hit ConnectionTimeoutError.`);
	if (sidekiqOn && i.dbPool < i.sidekiqConcurrency)
		problems.push(`Worker pool (${i.dbPool}) is smaller than Sidekiq concurrency (${i.sidekiqConcurrency}) — jobs will stall waiting for a connection.`);
	if (sq !== 'none' && i.dbPool < sqPool)
		problems.push(`Solid Queue pool (${i.dbPool}) is below its ${i.sqThreads} worker threads + ${SOLID_QUEUE_EXTRA} for polling and heartbeat (${sqPool}).`);

	// Global.
	if (!bouncer) {
		if (totalPeak > usable)
			problems.push(`Peak connections (${totalPeak}) exceed the ${usable} usable Postgres connections (max_connections ${i.maxConnections} − ${reservedText}) — add PgBouncer or lower concurrency.`);
	} else {
		if (clientsPerBouncer > i.maxClientConn)
			problems.push(`Peak client connections per PgBouncer (${clientsPerBouncer}) exceed max_client_conn (${i.maxClientConn}) — PgBouncer refuses the extra connections.`);
		if (serverCap > usable)
			problems.push(`PgBouncer can open ${serverCap} server connections (${i.bouncers} × default_pool_size ${i.poolSize}), more than the ${usable} usable Postgres connections (max_connections ${i.maxConnections} − ${reservedText}).`);
		if (i.pgbouncer === 'session' && clientsPerBouncer > i.poolSize)
			problems.push(`Session mode pins one server connection per client, and Rails keeps its pool connections open: ${clientsPerBouncer} clients per instance need ${clientsPerBouncer} server connections, but default_pool_size is ${i.poolSize}. The rest wait in PgBouncer's queue.`);
	}

	const verdict: Verdict = problems.length ? 'Risk' : 'OK';

	if (!bouncer) {
		// v1 note, unchanged (shown only on the safe path).
		if (problems.length === 0 && totalPeak > usable * NEAR_CEILING)
			notes.push(`Close to the ceiling (${pct(totalPeak, usable)}%). Consoles, migrations, and deploy overlap (old + new processes) also need connections.`);
		if (totalPeak <= usable && totalFullPools > usable)
			notes.push(`If every pool filled to its recommended size (load_async, Action Cable, threads you start), Rails could open ${totalFullPools} connections, above the ${usable} usable.`);
	} else {
		if (clientsPerBouncer <= i.maxClientConn && fullClientsPerBouncer > i.maxClientConn)
			notes.push(`If every pool filled to its recommended size, each PgBouncer would see ${fullClientsPerBouncer} clients, above max_client_conn (${i.maxClientConn}).`);
		if (i.pgbouncer === 'transaction' && clientsPerBouncer > i.poolSize)
			notes.push(`At peak, ${clientsPerBouncer} clients per instance share ${i.poolSize} server connections. That is what transaction mode is for, but a transaction waits in PgBouncer whenever all ${i.poolSize} are busy, so keep transactions short.`);
		if (problems.length === 0 && serverCap > usable * NEAR_CEILING)
			notes.push(`PgBouncer's server connections use ${pct(serverCap, usable)}% of usable Postgres slots. Migrations and consoles that bypass PgBouncer need the rest.`);
	}

	if (i.pgbouncer === 'transaction') {
		caveats.push('Session-level advisory locks do not work in transaction mode. Rails migrations take one: set advisory_locks: false, or run migrations directly against Postgres.');
		caveats.push('SET (without LOCAL), LISTEN, WITH HOLD cursors, SQL-level PREPARE and session temp tables are not supported in transaction mode. Use SET LOCAL inside a transaction, and pg_advisory_xact_lock instead of pg_advisory_lock.');
		caveats.push('Rails prepared statements need PgBouncer 1.21+ with max_prepared_statements above 0 (the default is 200 since 1.24). On older versions, set prepared_statements: false.');
	}

	return {
		webPool,
		workerPool,
		sqPool,
		recommendedPool,
		layers,
		totalPeak,
		totalFullPools,
		perHost,
		usable,
		postgresPeak,
		serverCap,
		clientsPerBouncer,
		fullClientsPerBouncer,
		suggestedMaxClientConn,
		problems,
		notes,
		caveats,
		verdict,
		cta: verdict === 'Risk',
	};
}

/** Headline sentence for the verdict strip. */
export function headline(i: PoolInputs, c: PoolCalc): string {
	if (c.verdict === 'Risk') return c.problems.length === 1 ? 'one problem to fix.' : `${c.problems.length} problems to fix.`;
	if (i.pgbouncer === 'none') {
		// v1 wording.
		return `Pool covers your threads, and peak connections (${c.totalPeak}) stay within the ${c.usable} usable Postgres connections.`;
	}
	return `Pool covers your threads, PgBouncer accepts the peak ${c.clientsPerBouncer} clients per instance, and its ${c.serverCap} server connections fit the ${c.usable} usable Postgres connections.`;
}

export const verdictWord = (v: Verdict): string => (v === 'OK' ? 'Safe' : v);

/** config/database.yml snippet (v1 lines, plus Solid Queue and PgBouncer additions). */
export function renderDatabaseYml(i: PoolInputs, c: PoolCalc): string {
	const rows: [string, number][] = [[`web (Puma, ${i.pumaThreads} threads)`, c.webPool]];
	if (i.sidekiqProcesses > 0) rows.push([`worker (Sidekiq, concurrency ${i.sidekiqConcurrency})`, c.workerPool]);
	if (i.solidQueue !== 'none') rows.push([`Solid Queue (${i.sqThreads} threads + ${SOLID_QUEUE_EXTRA})`, c.sqPool]);
	const w = Math.max(...rows.map(([label]) => label.length));
	const lines = ['production:', '  adapter: postgresql', '  # One pool per process: size it to the threads in THAT process + 2.'];
	for (const [label, pool] of rows) lines.push(`  #   ${label.padEnd(w)} → DB_POOL=${pool}`);
	lines.push(
		'  # Use a dedicated var, not RAILS_MAX_THREADS, so Sidekiq never inherits a web-sized pool.',
		`  pool: <%= ENV.fetch("DB_POOL", ${c.recommendedPool}) %>`,
	);
	if (i.pgbouncer !== 'none') {
		lines.push(
			'  # Through PgBouncer. Host and port are examples: use your own.',
			'  host: <%= ENV.fetch("PGBOUNCER_HOST", "127.0.0.1") %>',
			'  port: 6432',
		);
		if (i.pgbouncer === 'transaction') {
			lines.push(
				'  # Transaction mode: migrations take a session-level advisory lock.',
				'  advisory_locks: false',
				'  # Only on PgBouncer < 1.21, or with max_prepared_statements = 0:',
				'  # prepared_statements: false',
			);
		}
	}
	const peakLine =
		i.pgbouncer === 'none'
			? `  # Peak across all processes: ${c.totalPeak} of ${c.usable} usable Postgres connections`
			: `  # Peak across all processes: ${c.totalPeak} PgBouncer clients; Postgres sees at most ${c.serverCap} of ${c.usable} usable`;
	lines.push(peakLine);
	return lines.join('\n');
}

/** pgbouncer.ini snippet, or '' without PgBouncer. Example values are marked. */
export function renderPgbouncerIni(i: PoolInputs, c: PoolCalc): string {
	if (i.pgbouncer === 'none') return '';
	const clientNote =
		c.fullClientsPerBouncer > i.maxClientConn ? `raise to at least ${c.suggestedMaxClientConn} (every pool full)` : `every pool full needs ${c.fullClientsPerBouncer}`;
	const poolNote =
		c.serverCap > c.usable
			? `lower to at most ${Math.floor(c.usable / i.bouncers)} (usable Postgres slots ÷ ${i.bouncers})`
			: `Postgres sees up to ${i.bouncers} × ${i.poolSize} = ${c.serverCap}`;
	const lines = [
		'; pgbouncer.ini (per instance)',
		'[databases]',
		'; example: replace host and dbname with your own',
		'app_production = host=postgres.internal port=5432 dbname=app_production',
		'',
		'[pgbouncer]',
		'listen_port = 6432            ; example (PgBouncer default)',
		`pool_mode = ${i.pgbouncer}`,
		`default_pool_size = ${i.poolSize}       ; ${poolNote}`,
		`max_client_conn = ${i.maxClientConn}       ; ${clientNote}`,
	];
	if (i.pgbouncer === 'transaction') lines.push('max_prepared_statements = 200 ; default since 1.24; 0 disables (then prepared_statements: false)');
	return lines.join('\n');
}

/** Plain-text result for "Copy result". */
export function resultText(i: PoolInputs, c: PoolCalc): string {
	const out = [`${verdictWord(c.verdict)}: ${headline(i, c)}`];
	for (const p of [...c.problems, ...c.notes]) out.push(`- ${p}`);
	out.push('', 'Connection budget:');
	for (const l of c.layers) out.push(`  ${l.label}: ${l.processes} × ${l.perProcess} = ${l.peak} at peak (pool ${l.recommendedPool} each, ${l.fullPools} if full)`);
	out.push(`  Rails total: ${c.totalPeak} at peak, ${c.totalFullPools} if every pool is full`);
	if (i.pgbouncer !== 'none') out.push(`  PgBouncer (${i.pgbouncer}): ${c.clientsPerBouncer} clients per instance, ${c.serverCap} server connections`);
	out.push(`  Postgres usable: ${c.usable} (max_connections ${i.maxConnections} − ${SUPERUSER_RESERVED} superuser${i.reserved ? ` − ${i.reserved} reserved` : ''})`);
	if (c.caveats.length) {
		out.push('', 'Transaction mode caveats:');
		for (const cv of c.caveats) out.push(`- ${cv}`);
	}
	out.push('', '# config/database.yml', renderDatabaseYml(i, c));
	const ini = renderPgbouncerIni(i, c);
	if (ini) out.push('', ini);
	return out.join('\n');
}
