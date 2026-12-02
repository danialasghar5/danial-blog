import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	DEFAULTS,
	SHARE_KEYS,
	calculate,
	headline,
	parseInputs,
	renderDatabaseYml,
	renderPgbouncerIni,
	resultText,
	sanitizeShared,
	shareState,
	type PoolInputs,
	type PoolRaw,
} from './logic.ts';
import { decodeHashState, encodeHashState } from '../_shared/hash-state.ts';

const raw = (over: Partial<PoolRaw> = {}): PoolRaw => ({ ...DEFAULTS, ...over });
const ok = (over: Partial<PoolRaw> = {}): PoolInputs => {
	const r = parseInputs(raw(over));
	if (!r.ok) throw new Error(r.errors.map((e) => e.message).join('; '));
	return r.value;
};

// ---------------------------------------------------------------------------------------------
// v1 reference implementation, copied from the hand-built page
// src/pages/tools/connection-pool-calculator.astro (removed in the v2 migration). Only the DOM
// writes are replaced by return values; the arithmetic and strings are verbatim.
function v1(pumaW: number, pumaT: number, skP: number, skC: number, pool: number, dbMax: number) {
	const RESERVED = 3; // Postgres superuser_reserved_connections default
	const HEADROOM = 2;
	const webPool = pumaT + HEADROOM;
	const workerPool = skC + HEADROOM;
	const recommendedPool = Math.max(webPool, workerPool);
	// Worst case: every thread in every process holds a connection.
	const totalPeak = pumaW * pumaT + skP * skC;
	const usable = Math.max(dbMax - RESERVED, 0);

	const problems: string[] = [];
	if (pool < pumaT)
		problems.push(`Web pool (${pool}) is smaller than Puma threads (${pumaT}) — web requests will hit ConnectionTimeoutError.`);
	if (pool < skC)
		problems.push(`Worker pool (${pool}) is smaller than Sidekiq concurrency (${skC}) — jobs will stall waiting for a connection.`);
	if (totalPeak > usable)
		problems.push(`Peak connections (${totalPeak}) exceed the ${usable} usable Postgres connections (max_connections ${dbMax} − ${RESERVED} reserved) — add PgBouncer or lower concurrency.`);

	let safeText: string | null = null;
	let note: string | null = null;
	if (problems.length === 0) {
		safeText = `Pool covers your threads, and peak connections (${totalPeak}) stay within the ${usable} usable Postgres connections.`;
		if (totalPeak > usable * 0.8)
			note = `Close to the ceiling (${Math.round((totalPeak / usable) * 100)}%). Consoles, migrations, and deploy overlap (old + new processes) also need connections.`;
	}

	const web = `web (Puma, ${pumaT} threads)`;
	const worker = `worker (Sidekiq, concurrency ${skC})`;
	const w = Math.max(web.length, worker.length);
	const snippet = [
		'production:',
		'  adapter: postgresql',
		'  # One pool per process: size it to the threads in THAT process + 2.',
		`  #   ${web.padEnd(w)} → DB_POOL=${webPool}`,
		`  #   ${worker.padEnd(w)} → DB_POOL=${workerPool}`,
		'  # Use a dedicated var, not RAILS_MAX_THREADS, so Sidekiq never inherits a web-sized pool.',
		`  pool: <%= ENV.fetch("DB_POOL", ${recommendedPool}) %>`,
		`  # Peak across all processes: ${totalPeak} of ${usable} usable Postgres connections`,
	].join('\n');

	return { webPool, workerPool, recommendedPool, totalPeak, usable, problems, verdict: problems.length === 0 ? 'ok' : 'risk', safeText, note, snippet };
}
// ---------------------------------------------------------------------------------------------

test('v1 parity: a grid of v1 inputs gives identical pools, totals, verdicts, messages and snippet', () => {
	let cases = 0;
	for (const pumaW of [1, 2, 3, 8])
		for (const pumaT of [1, 3, 5, 16])
			for (const skP of [1, 2, 5])
				for (const skC of [1, 5, 10, 25])
					for (const pool of [1, 5, 7, 12, 30])
						for (const dbMax of [1, 3, 4, 20, 50, 100, 500]) {
							const ref = v1(pumaW, pumaT, skP, skC, pool, dbMax);
							const i = ok({
								pumaWorkers: String(pumaW),
								pumaThreads: String(pumaT),
								sidekiqProcesses: String(skP),
								sidekiqConcurrency: String(skC),
								dbPool: String(pool),
								maxConnections: String(dbMax),
							});
							const c = calculate(i);
							const at = `${pumaW}/${pumaT}/${skP}/${skC}/${pool}/${dbMax}`;
							assert.equal(c.webPool, ref.webPool, at);
							assert.equal(c.workerPool, ref.workerPool, at);
							assert.equal(c.recommendedPool, ref.recommendedPool, at);
							assert.equal(c.totalPeak, ref.totalPeak, at);
							assert.equal(c.usable, ref.usable, at);
							assert.deepEqual(c.problems, ref.problems, at);
							assert.equal(c.verdict === 'OK' ? 'ok' : 'risk', ref.verdict, at);
							assert.equal(c.notes.find((n) => n.startsWith('Close to the ceiling')) ?? null, ref.note, at);
							if (ref.safeText) assert.equal(headline(i, c), ref.safeText, at);
							assert.equal(renderDatabaseYml(i, c), ref.snippet, at);
							cases++;
						}
	assert.equal(cases, 6720);
});

test('defaults open on the v1 Risk: pool 5 below Sidekiq concurrency 10', () => {
	const c = calculate(ok());
	assert.equal(c.verdict, 'Risk');
	assert.equal(c.cta, true);
	assert.equal(c.problems.length, 1);
	assert.match(c.problems[0], /Worker pool \(5\) is smaller than Sidekiq concurrency \(10\)/);
	assert.equal(c.totalPeak, 20);
	assert.equal(c.usable, 97);
});

test('article example: 2 servers × 2 workers × pool 7 + 3 Sidekiq × pool 12 = 64 with full pools', () => {
	// src/content/blog/rails-connection-pool-exhaustion.mdx, Rule 4.
	const i = ok({ hosts: '2', pumaWorkers: '2', pumaThreads: '5', sidekiqProcesses: '3', sidekiqConcurrency: '10', dbPool: '12', maxConnections: '100' });
	const c = calculate(i);
	assert.equal(c.layers[0].fullPools, 28);
	assert.equal(c.layers[1].fullPools, 36);
	assert.equal(c.totalFullPools, 64);
	assert.equal(c.totalPeak, 2 * 2 * 5 + 3 * 10);
	assert.equal(c.perHost, 10);
	assert.equal(c.verdict, 'OK');
});

test('hosts multiply the web layer only; Sidekiq processes are a fleet total', () => {
	const c = calculate(ok({ hosts: '4', dbPool: '12' }));
	assert.equal(c.layers[0].processes, 8);
	assert.equal(c.layers[0].peak, 40);
	assert.equal(c.layers[1].processes, 1);
	assert.equal(c.totalPeak, 50);
});

test('reserved connections reduce the usable slots', () => {
	const c = calculate(ok({ dbPool: '12', maxConnections: '25', reserved: '5' }));
	assert.equal(c.usable, 17);
	assert.equal(c.verdict, 'Risk');
	assert.match(c.problems[0], /max_connections 25 − 3 superuser − 5 reserved/);
	const bad = parseInputs(raw({ maxConnections: '10', reserved: '7' }));
	assert.equal(bad.ok, false);
});

test('zero Sidekiq processes skips the worker pool check', () => {
	const c = calculate(ok({ sidekiqProcesses: '0' }));
	assert.equal(c.layers.length, 1);
	assert.equal(c.verdict, 'OK');
	assert.equal(c.recommendedPool, 7);
	assert.doesNotMatch(renderDatabaseYml(ok({ sidekiqProcesses: '0' }), c), /Sidekiq, concurrency/);
});

test('Solid Queue: threads + 2 per worker process (Puma plugin per host, bin/jobs total)', () => {
	const puma = calculate(ok({ dbPool: '12', hosts: '3', solidQueue: 'puma', sqThreads: '3', sqProcesses: '2' }));
	const sq = puma.layers.find((l) => l.id === 'solidQueue');
	assert.equal(puma.sqPool, 5);
	assert.equal(sq?.processes, 6);
	assert.equal(sq?.peak, 30);
	assert.equal(puma.perHost, 2 * 5 + 2 * 5);
	const jobs = calculate(ok({ dbPool: '12', hosts: '3', solidQueue: 'jobs', sqThreads: '3', sqProcesses: '2' }));
	assert.equal(jobs.layers.find((l) => l.id === 'solidQueue')?.processes, 2);
	const small = calculate(ok({ dbPool: '12', solidQueue: 'jobs', sqThreads: '11' }));
	assert.equal(small.verdict, 'Risk');
	assert.match(small.problems[0], /Solid Queue pool \(12\) is below its 11 worker threads \+ 2/);
	assert.equal(small.recommendedPool, 13);
});

test('PgBouncer transaction mode: Postgres sees instances × default_pool_size', () => {
	// 20 Puma workers × 5 + 4 Sidekiq × 25 = 200 clients; direct, that exceeds 97 usable.
	const over = { pumaWorkers: '20', sidekiqProcesses: '4', sidekiqConcurrency: '25', dbPool: '30' };
	assert.equal(calculate(ok(over)).verdict, 'Risk');
	const i = ok({ ...over, pgbouncer: 'transaction', poolSize: '40', maxClientConn: '300' });
	const c = calculate(i);
	assert.equal(c.totalPeak, 200);
	assert.equal(c.serverCap, 40);
	assert.equal(c.postgresPeak, 40);
	assert.equal(c.problems.length, 0);
	assert.equal(c.verdict, 'OK');
	assert.match(c.notes.join(' '), /200 clients per instance share 40 server connections/);
	assert.equal(c.caveats.length, 3);
	assert.match(c.caveats.join(' '), /advisory/);
	assert.match(c.caveats.join(' '), /prepared_statements: false/);
	const yml = renderDatabaseYml(i, c);
	assert.match(yml, /advisory_locks: false/);
	assert.match(yml, /# prepared_statements: false/);
	const ini = renderPgbouncerIni(i, c);
	assert.match(ini, /pool_mode = transaction/);
	assert.match(ini, /default_pool_size = 40/);
	assert.match(ini, /max_client_conn = 300/);
	assert.match(ini, /max_prepared_statements = 200/);
	assert.match(ini, /; example/);
});

test('PgBouncer: max_client_conn and server cap problems', () => {
	const i = ok({ pumaWorkers: '20', dbPool: '12', pgbouncer: 'transaction', poolSize: '120', maxClientConn: '100' });
	const c = calculate(i);
	assert.equal(c.verdict, 'Risk');
	assert.equal(c.clientsPerBouncer, 110);
	assert.match(c.problems.join(' '), /exceed max_client_conn \(100\)/);
	assert.match(c.problems.join(' '), /120 server connections/);
	assert.match(renderPgbouncerIni(i, c), /lower to at most 97/);
	// Two instances split the clients.
	const two = calculate(ok({ pumaWorkers: '20', dbPool: '12', pgbouncer: 'transaction', poolSize: '40', maxClientConn: '100', bouncers: '2' }));
	assert.equal(two.clientsPerBouncer, 55);
	assert.equal(two.serverCap, 80);
	assert.equal(two.problems.length, 0);
});

test('PgBouncer session mode does not multiplex Rails pool connections', () => {
	const c = calculate(ok({ pumaWorkers: '6', dbPool: '12', pgbouncer: 'session', poolSize: '20' }));
	assert.equal(c.totalPeak, 40);
	assert.equal(c.verdict, 'Risk');
	assert.match(c.problems[0], /Session mode pins one server connection per client/);
	assert.equal(c.caveats.length, 0);
	const fits = calculate(ok({ dbPool: '12', pgbouncer: 'session', poolSize: '25' }));
	assert.equal(fits.verdict, 'OK');
	assert.doesNotMatch(renderDatabaseYml(ok({ pgbouncer: 'session' }), fits), /advisory_locks/);
});

test('without PgBouncer the ini snippet is empty', () => {
	const i = ok();
	assert.equal(renderPgbouncerIni(i, calculate(i)), '');
});

test('validation: field errors, never a thrown error', () => {
	const r = parseInputs(raw({ pumaThreads: '0', dbPool: 'abc', maxConnections: '1.5', pgbouncer: 'statement' }));
	assert.equal(r.ok, false);
	if (!r.ok) {
		const fields = r.errors.map((e) => e.field).sort();
		assert.deepEqual(fields, ['dbPool', 'maxConnections', 'pgbouncer', 'pumaThreads']);
	}
	// Hidden fields are not validated while their feature is off.
	assert.equal(parseInputs(raw({ poolSize: 'x', sqThreads: '' })).ok, true);
	assert.equal(parseInputs(raw({ pgbouncer: 'transaction', poolSize: 'x' })).ok, false);
});

test('share link round-trips through the hash encoding', () => {
	const i = ok({ hosts: '3', pgbouncer: 'transaction', poolSize: '30', maxClientConn: '400', bouncers: '2', solidQueue: 'puma', sqThreads: '4', sqProcesses: '2', reserved: '5' });
	const hash = encodeHashState(shareState(i));
	assert.ok(hash);
	const decoded = decodeHashState(hash!, SHARE_KEYS);
	assert.ok(decoded);
	const kept = sanitizeShared(decoded!);
	assert.deepEqual(Object.keys(kept).sort(), [...SHARE_KEYS].sort());
	const back = ok(kept);
	assert.deepEqual(back, i);
	// Off features leave their fields out of the link.
	assert.deepEqual(Object.keys(shareState(ok())).includes('poolSize'), false);
});

test('prefill from another tool: valid keys kept, invalid dropped', () => {
	const kept = sanitizeShared({ pumaWorkers: '4', pumaThreads: '3', sidekiqConcurrency: '-1', hosts: '2', maxConnections: '200', reserved: '150', pgbouncer: 'nope', sqThreads: 'NaN' });
	assert.deepEqual(kept, { pumaWorkers: '4', pumaThreads: '3', hosts: '2', maxConnections: '200', reserved: '150' });
	// reserved is checked against the shared maxConnections, not the default 100.
	assert.equal(sanitizeShared({ reserved: '150' }).reserved, undefined);
});

test('outputs never contain NaN, Infinity or undefined', () => {
	for (const over of [
		{},
		{ maxConnections: '1' },
		{ maxConnections: '3', dbPool: '1' },
		{ sidekiqProcesses: '0', pgbouncer: 'transaction', bouncers: '7' },
		{ pgbouncer: 'session', solidQueue: 'jobs', maxConnections: '4' },
		{ pumaWorkers: '256', pumaThreads: '256', hosts: '1000', sidekiqProcesses: '1000', sidekiqConcurrency: '1000', maxConnections: '262143' },
	] as Partial<PoolRaw>[]) {
		const i = ok(over);
		const text = resultText(i, calculate(i));
		assert.doesNotMatch(text, /NaN|Infinity|undefined/, JSON.stringify(over));
	}
});
