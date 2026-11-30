import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	DEFAULTS,
	HASH_KEYS,
	VALUE_KEYS,
	buildReport,
	check,
	formatDuration,
	niceDown,
	niceUp,
	parseDuration,
	parseInput,
	sanitizeShared,
	suggest,
	toHashState,
	type Parsed,
	type RawInput,
} from './logic.ts';
import { decodeHashState, encodeHashState } from '../_shared/hash-state.ts';

const ok = (raw: RawInput = {}): Parsed => {
	const r = parseInput({ ...DEFAULTS, ...raw });
	if (!r.ok) assert.fail(JSON.stringify(r.errors));
	return r.value;
};
const ms = (raw: string) => {
	const r = parseDuration(raw, 'x', 'X');
	return r.ok ? r.value : null;
};

test('durations: Postgres units, plain numbers are milliseconds, 0 disables', () => {
	assert.equal(ms('500'), 500);
	assert.equal(ms('500ms'), 500);
	assert.equal(ms('5s'), 5000);
	assert.equal(ms('5 s'), 5000);
	assert.equal(ms('1.5s'), 1500);
	assert.equal(ms('2min'), 120000);
	assert.equal(ms('1h'), 3600000);
	assert.equal(ms('1d'), 86400000);
	assert.equal(ms('0'), 0);
	assert.equal(ms('2147483647'), 2147483647);
	for (const bad of ['', '-1', '5S', '5sec', '0.5ms', '25d', '2147483648', 'abc', "5s'; DROP ROLE x", 'NaN', 'Infinity']) assert.equal(ms(bad), null, bad);
});

test('formatDuration picks the largest whole unit', () => {
	assert.deepEqual([0, 1500, 5000, 90000, 120000, 3600000, 5400000].map(formatDuration), ['0', '1500ms', '5s', '90s', '2min', '1h', '90min']);
	assert.equal(niceDown(7500), 5000);
	assert.equal(niceDown(50), 100);
	assert.equal(niceUp(6000), 10000);
	assert.equal(niceUp(15000), 15000);
	assert.equal(niceUp(90000000), 90000000);
});

// Hand-derived from the stated rules for the example profile: 15 s deadline, 250 ms web p99, 2 s job p99.
test('oracle: suggestions for the example profile', () => {
	const s = suggest({ pg: '17', req: 15, webP99: 250, jobP99: 2000 });
	const got = Object.fromEntries(VALUE_KEYS.map((k) => [k, formatDuration(s[k].ms)]));
	assert.deepEqual(got, { wS: '5s', wL: '1s', wI: '15s', wT: '30s', jS: '10s', jL: '2s', jI: '1min', jT: '0', mS: '0', mL: '1s' });
	assert.deepEqual(Object.fromEntries(VALUE_KEYS.map((k) => [k, DEFAULTS[k]])), got);
	for (const k of VALUE_KEYS) assert.ok(s[k].reason.length > 20, k);
});

test('oracle: web statement_timeout rule in its three cases', () => {
	// 3 × 4 s = 12 s ≤ 15 s (half of 30 s) → half the deadline.
	assert.equal(suggest({ pg: '17', req: 30, webP99: 4000, jobP99: 1 }).wS.ms, 15000);
	assert.equal(suggest({ pg: '17', req: 30, webP99: 4000, jobP99: 1 }).wL.ms, 3000); // niceDown(3,750)
	// 3 × 2 s = 6 s: above 5 s, within 10 s → rounded up to 10 s, capped at the deadline.
	assert.equal(suggest({ pg: '17', req: 10, webP99: 2000, jobP99: 1 }).wS.ms, 10000);
	// 3 × 2 s = 6 s above the 5 s deadline → the deadline, and the reason says so.
	const s3 = suggest({ pg: '17', req: 5, webP99: 2000, jobP99: 1 }).wS;
	assert.equal(s3.ms, 5000);
	assert.match(s3.reason, /will be cancelled/);
});

test('suggested values never conflict with each other', () => {
	for (const req of [1, 5, 15, 30, 60, 300]) {
		for (const webP99 of [5, 100, 1000, 10000]) {
			for (const jobP99 of [10, 2000, 600000]) {
				const s = suggest({ pg: '17', req, webP99, jobP99 });
				assert.ok(s.wL.ms < s.wS.ms, `web lock < statement ${req}/${webP99}`);
				assert.ok(s.jL.ms < s.jS.ms, 'jobs lock < statement');
				assert.ok(s.wT.ms > s.wS.ms && s.wT.ms > s.wI.ms, 'tx longer than statement and idle');
				assert.ok(s.mL.ms <= s.wL.ms, 'migration lock ≤ web lock');
				assert.ok(s.wS.ms <= req * 1000, 'web statement within the deadline');
			}
		}
	}
});

test('defaults: consistent, no CTA', () => {
	const r = buildReport(ok());
	assert.equal(r.risk, false);
	assert.equal(r.cta, false);
	assert.equal(r.verdictWord, 'Consistent');
	assert.doesNotMatch(r.plainText, /NaN|undefined|Infinity/);
});

test('checks: lock ≥ statement, web over the deadline, under p99, migrations without lock_timeout', () => {
	const f = (raw: RawInput) => check(ok(raw)).map((x) => `${x.level}:${x.text}`);
	assert.ok(f({ wL: '5s' }).some((t) => t.startsWith('risk:Web requests: lock_timeout (5s) is not below')));
	assert.ok(f({ jL: '20s' }).some((t) => t.startsWith('risk:Background jobs: lock_timeout')));
	assert.ok(f({ wS: '20s' }).some((t) => /longer than the 15s request deadline/.test(t)));
	assert.ok(f({ wS: '200ms', wL: '100ms', mL: '100ms' }).some((t) => t.startsWith('risk:') && /at or below your p99/.test(t)));
	assert.ok(f({ wS: '500ms', wL: '100ms', mL: '100ms' }).some((t) => t.startsWith('warn:') && /under 3 ×/.test(t)));
	assert.ok(f({ mL: '0' }).some((t) => t.startsWith('risk:Migrations: lock_timeout is off')));
	assert.ok(f({ mL: '2s' }).some((t) => t.startsWith('warn:Migrations: lock_timeout (2s) is longer than the web')));
	assert.ok(f({ wS: '0' }).some((t) => t.startsWith('risk:Web requests: statement_timeout is off')));
	assert.ok(f({ wT: '5s' }).some((t) => t.startsWith('warn:') && /Postgres ignores the longer setting/.test(t)));
	assert.ok(f({ wI: '0' }).some((t) => t.startsWith('warn:') && /vacuum/.test(t)));
	const r = buildReport(ok({ wL: '5s' }));
	assert.equal(r.cta, true);
	assert.equal(r.verdictWord, 'Fix');
});

test('PostgreSQL 13–16: transaction_timeout is left out everywhere', () => {
	const r = buildReport(ok({ pg: '13-16' }));
	assert.doesNotMatch(r.yml, /transaction_timeout:/);
	assert.doesNotMatch(r.sql, /transaction_timeout/);
	assert.ok(r.findings.some((x) => /only in PostgreSQL 17/.test(x.text)));
	const r17 = buildReport(ok());
	assert.match(r17.yml, /transaction_timeout: <%= ENV\.fetch\("PG_TRANSACTION_TIMEOUT", "30s"\) %>/);
	assert.match(r17.yml, /Migrations[\s\S]*PG_TRANSACTION_TIMEOUT=0/);
});

test('generated config: database.yml variables, ALTER ROLE, SET LOCAL and the non-transactional form', () => {
	const r = buildReport(ok());
	assert.match(r.yml, /statement_timeout: <%= ENV\.fetch\("PG_STATEMENT_TIMEOUT", "5s"\) %>/);
	assert.match(r.yml, /PG_STATEMENT_TIMEOUT=10s PG_LOCK_TIMEOUT=2s/);
	assert.match(r.sql, /ALTER ROLE app_web SET statement_timeout = '5s';/);
	assert.match(r.sql, /ALTER ROLE app_migrate SET statement_timeout = 0;/);
	assert.match(r.migration, /execute "SET LOCAL lock_timeout = '1s'"/);
	assert.match(r.migration, /disable_ddl_transaction![\s\S]*SET lock_timeout = '1s'[\s\S]*ensure/);
});

test('validation: profile ranges and version choice', () => {
	const bad = (raw: RawInput, field: string) => {
		const r = parseInput({ ...DEFAULTS, ...raw });
		assert.equal(r.ok, false);
		if (!r.ok) assert.ok(r.errors.some((e) => e.field === field), JSON.stringify(r.errors));
	};
	bad({ pg: '12' }, 'pg');
	bad({ req: '0' }, 'req');
	bad({ webP99: '' }, 'webP99');
	bad({ jobP99: '-5' }, 'jobP99');
	bad({ wS: '5 seconds' }, 'wS');
});

test('share link round-trips exactly; invalid values are dropped', () => {
	const x = ok({ pg: '13-16', req: '30', wS: '12s', mL: '500ms' });
	const back = decodeHashState(encodeHashState(toHashState(x)) as string, HASH_KEYS) as Record<string, string>;
	const { raw, dropped } = sanitizeShared(back);
	assert.deepEqual(dropped, []);
	assert.deepEqual(ok(raw), x);
	const evil = sanitizeShared({ wS: "1s'; DROP TABLE users; --", pg: '99', jL: '3s' });
	assert.deepEqual(evil.raw, { jL: '3s' });
	assert.deepEqual(evil.dropped.sort(), ['pg', 'wS']);
});
