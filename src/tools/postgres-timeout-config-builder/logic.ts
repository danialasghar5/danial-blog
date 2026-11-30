// Postgres timeout config builder (TOOLS_ROADMAP.md §7 #12). Pure functions only.
//
// Postgres semantics (verified 2026-11-30, postgresql.org/docs/17/runtime-config-client.html):
//  - statement_timeout: aborts any statement that takes longer; measured from arrival at the server.
//  - lock_timeout: aborts a statement that waits longer for a lock; applies to each lock acquisition
//    separately. "if statement_timeout is nonzero, it is rather pointless to set lock_timeout to the
//    same or larger value, since the statement timeout would always trigger first."
//  - idle_in_transaction_session_timeout: terminates a session idle inside an open transaction.
//  - transaction_timeout (PostgreSQL 17 and later only; absent from the 16 docs): terminates a session
//    whose transaction runs longer. "If transaction_timeout is shorter or equal to
//    idle_in_transaction_session_timeout or statement_timeout then the longer timeout is ignored."
//  - Values without units are milliseconds; 0 disables each timeout (the default for all four).
//  - Setting them in postgresql.conf "is not recommended because it would affect all sessions"
//    (statement_timeout, lock_timeout, transaction_timeout).
//  - SET LOCAL outside a transaction block "emits a warning and otherwise has no effect"
//    (docs/17/sql-set.html). ALTER ROLE … SET becomes the session default at login (sql-alterrole.html).
// Rails (verified in activerecord/lib/active_record/connection_adapters/postgresql_adapter.rb at
// v7.1.5, v8.0.2 and v8.1.0): database.yml `variables:` are sent as `SET SESSION key TO value` when
// each connection is configured; 55P03 maps to ActiveRecord::LockWaitTimeout and 57014 to
// ActiveRecord::QueryCanceled.
//
// Suggested values come from simple stated rules applied to the profile you enter. They are starting
// points, not recommendations measured from your data.

import { failure, parseChoice, parseNumberField, success, type FieldError, type Result } from '../_shared/validate.ts';

export const PG_VERSIONS = ['13-16', '17'] as const;
export type PgVersion = (typeof PG_VERSIONS)[number];

export const VALUE_KEYS = ['wS', 'wL', 'wI', 'wT', 'jS', 'jL', 'jI', 'jT', 'mS', 'mL'] as const;
export type ValueKey = (typeof VALUE_KEYS)[number];
export const PROFILE_KEYS = ['pg', 'req', 'webP99', 'jobP99'] as const;
export const HASH_KEYS = [...PROFILE_KEYS, ...VALUE_KEYS] as const;
export type RawInput = Partial<Record<(typeof HASH_KEYS)[number], string>>;

export type Role = 'web' | 'jobs' | 'migrate';
export type Param = 'statement' | 'lock' | 'idle' | 'tx';
export const PG_NAME: Record<Param, string> = {
	statement: 'statement_timeout',
	lock: 'lock_timeout',
	idle: 'idle_in_transaction_session_timeout',
	tx: 'transaction_timeout',
};
export const KEY_INFO: Record<ValueKey, { role: Role; param: Param }> = {
	wS: { role: 'web', param: 'statement' },
	wL: { role: 'web', param: 'lock' },
	wI: { role: 'web', param: 'idle' },
	wT: { role: 'web', param: 'tx' },
	jS: { role: 'jobs', param: 'statement' },
	jL: { role: 'jobs', param: 'lock' },
	jI: { role: 'jobs', param: 'idle' },
	jT: { role: 'jobs', param: 'tx' },
	mS: { role: 'migrate', param: 'statement' },
	mL: { role: 'migrate', param: 'lock' },
};
export const ROLE_LABEL: Record<Role, string> = { web: 'Web requests', jobs: 'Background jobs', migrate: 'Migrations' };

/** Largest value these settings accept: INT_MAX milliseconds (about 24.8 days). */
export const MAX_MS = 2147483647;

export interface Profile {
	pg: PgVersion;
	/** Request deadline, seconds (proxy or Rack timeout). */
	req: number;
	/** Slowest normal web query, p99, ms. */
	webP99: number;
	/** Slowest normal job query, p99, ms. */
	jobP99: number;
}

export interface Parsed {
	profile: Profile;
	values: Record<ValueKey, number>;
}

/** Example profile, not data: the page asks for your own numbers. */
export const PROFILE_DEFAULTS: Record<(typeof PROFILE_KEYS)[number], string> = { pg: '17', req: '15', webP99: '250', jobP99: '2000' };

const UNITS: Record<string, number> = { ms: 1, s: 1000, min: 60000, h: 3600000, d: 86400000 };

/** Parse a Postgres duration ("500", "500ms", "5s", "2min", "1h", "1d", "0"). Plain numbers are ms, as in Postgres. */
export function parseDuration(raw: string | undefined, field: string, label: string): { ok: true; value: number } | { ok: false; error: FieldError } {
	const text = (raw ?? '').trim();
	const err = (message: string) => ({ ok: false as const, error: { field, message } });
	if (text === '') return err(`${label} is required. Use 0 to turn it off.`);
	const m = /^(\d+(?:\.\d+)?)\s*(ms|s|min|h|d)?$/.exec(text);
	if (!m) return err(`${label} must be a number with an optional unit: ms, s, min, h or d (for example 5s).`);
	const ms = Number(m[1]) * UNITS[m[2] ?? 'ms'];
	if (!Number.isFinite(ms) || Math.abs(ms - Math.round(ms)) > 1e-6) return err(`${label} must come to a whole number of milliseconds.`);
	if (ms > MAX_MS) return err(`${label} must be at most 2147483647ms (about 24.8 days).`);
	return { ok: true, value: Math.round(ms) };
}

/** Canonical Postgres text for a value in ms: 0 → "0", 5000 → "5s", 120000 → "2min". */
export function formatDuration(ms: number): string {
	if (ms === 0) return '0';
	if (ms % 3600000 === 0) return `${ms / 3600000}h`;
	if (ms % 60000 === 0) return `${ms / 60000}min`;
	if (ms % 1000 === 0) return `${ms / 1000}s`;
	return `${ms}ms`;
}

const LADDER = [100, 200, 250, 500, 1000, 2000, 3000, 5000, 10000, 15000, 20000, 30000, 45000, 60000, 90000, 120000, 180000, 300000, 600000, 900000, 1200000, 1800000, 3600000, 7200000, 10800000, 21600000, 43200000, 86400000];
/** Round down to a value from the ladder (100 ms at least). */
export const niceDown = (ms: number): number => LADDER.filter((v) => v <= ms).pop() ?? LADDER[0];
/** Round up to a value from the ladder (or whole hours past it). */
export const niceUp = (ms: number): number => LADDER.find((v) => v >= ms) ?? Math.min(MAX_MS, Math.ceil(ms / 3600000) * 3600000);

export interface Suggestion {
	ms: number;
	reason: string;
}

/** Suggested values from the profile, each with the rule that produced it. */
export function suggest(p: Profile): Record<ValueKey, Suggestion> {
	const f = formatDuration;
	const deadline = p.req * 1000;
	const webFloor = p.webP99 * 3;
	let wS: Suggestion;
	if (webFloor <= deadline / 2) {
		wS = { ms: niceDown(deadline / 2), reason: `About half the ${f(deadline)} request deadline, so one query cannot use the whole request; still above 3 × your ${f(p.webP99)} p99.` };
	} else if (webFloor <= deadline) {
		wS = { ms: Math.min(niceUp(webFloor), deadline), reason: `3 × your ${f(p.webP99)} p99 query time, which leaves little room under the ${f(deadline)} request deadline.` };
	} else {
		wS = { ms: niceDown(deadline), reason: `The ${f(deadline)} request deadline. 3 × your p99 is above it, so slow-but-normal queries will be cancelled.` };
	}
	const wL = { ms: niceDown(wS.ms / 4), reason: 'About a quarter of the web statement_timeout: a request should give up on a lock quickly instead of queueing behind a migration or a long transaction.' };
	const wI = { ms: niceUp(deadline), reason: `The request deadline: a web transaction idle for ${f(niceUp(deadline))} belongs to a request that has already gone.` };
	const wT = { ms: niceUp(2 * deadline), reason: 'Twice the request deadline. No web transaction should outlive its request; this setting ends the session (PostgreSQL 17+).' };
	const jSms = Math.max(1000, niceUp(p.jobP99 * 3));
	const jS = { ms: jSms, reason: `3 × your ${f(p.jobP99)} p99 job query time. Jobs have no request deadline, so the query time sets the bound.` };
	const jL = { ms: niceDown(jSms / 4), reason: 'About a quarter of the job statement_timeout, so a job fails and retries instead of waiting long on a lock.' };
	const jI = { ms: niceUp(Math.max(60000, jSms)), reason: 'At least a minute, and no shorter than the job statement_timeout: room for a job that does a little work between queries inside a transaction.' };
	const jT = { ms: 0, reason: 'Off: batch jobs can legitimately run long transactions. Set it if yours never should.' };
	const mL = { ms: niceDown(wL.ms), reason: 'No longer than the web lock_timeout. While a migration waits for its lock, web queries on that table queue behind it.' };
	const mS = { ms: 0, reason: 'Off for migrations: index builds and backfills on large tables can run for a long time. lock_timeout still stops the migration from queueing.' };
	return { wS, wL, wI, wT, jS, jL, jI, jT, mS, mL };
}

export function defaultRaw(): Required<RawInput> {
	const p: Profile = { pg: '17', req: 15, webP99: 250, jobP99: 2000 };
	const s = suggest(p);
	const out = { ...PROFILE_DEFAULTS } as Required<RawInput>;
	for (const k of VALUE_KEYS) out[k] = formatDuration(s[k].ms);
	return out;
}

export const DEFAULTS = defaultRaw();

export function parseProfile(raw: RawInput): Result<Profile> {
	const errors: FieldError[] = [];
	const pgR = parseChoice(raw.pg ?? DEFAULTS.pg, PG_VERSIONS, 'pg', 'PostgreSQL version');
	if (!pgR.ok) errors.push(pgR.error);
	const n = (k: 'req' | 'webP99' | 'jobP99', label: string, min: number, max: number) => {
		const r = parseNumberField(raw[k] ?? DEFAULTS[k], { field: k, label, min, max });
		if (!r.ok) errors.push(r.error);
		return r.ok ? (r.value as number) : 0;
	};
	const req = n('req', 'Request deadline (s)', 1, 3600);
	const webP99 = n('webP99', 'Web p99 query time (ms)', 1, 3600000);
	const jobP99 = n('jobP99', 'Job p99 query time (ms)', 1, 86400000);
	if (errors.length) return failure(errors);
	return success({ pg: pgR.ok ? pgR.value : '17', req, webP99, jobP99 });
}

export function parseInput(raw: RawInput): Result<Parsed> {
	const pr = parseProfile(raw);
	const errors: FieldError[] = pr.ok ? [] : [...pr.errors];
	const values = {} as Record<ValueKey, number>;
	for (const k of VALUE_KEYS) {
		const { role, param } = KEY_INFO[k];
		const r = parseDuration(raw[k] ?? DEFAULTS[k], k, `${ROLE_LABEL[role]} ${PG_NAME[param]}`);
		if (r.ok) values[k] = r.value;
		else errors.push(r.error);
	}
	if (errors.length || !pr.ok) return failure(errors);
	return success({ profile: pr.value, values });
}

/** Keep share-link values that validate on their own; report the rest. */
export function sanitizeShared(state: Record<string, string>): { raw: RawInput; dropped: string[] } {
	const raw: RawInput = {};
	const dropped: string[] = [];
	for (const key of HASH_KEYS) {
		const v = state[key];
		if (v === undefined) continue;
		if (parseInput({ ...DEFAULTS, [key]: v }).ok) raw[key] = v;
		else dropped.push(key);
	}
	return { raw, dropped };
}

export interface Finding {
	level: 'risk' | 'warn' | 'info';
	role: Role | 'all';
	text: string;
}

const ROLE_KEYS: Record<Role, Partial<Record<Param, ValueKey>>> = {
	web: { statement: 'wS', lock: 'wL', idle: 'wI', tx: 'wT' },
	jobs: { statement: 'jS', lock: 'jL', idle: 'jI', tx: 'jT' },
	migrate: { statement: 'mS', lock: 'mL' },
};

/** Checks on the values you will actually ship. */
export function check(x: Parsed): Finding[] {
	const { profile: p, values: v } = x;
	const f = formatDuration;
	const out: Finding[] = [];
	const pg17 = p.pg === '17';
	for (const role of ['web', 'jobs', 'migrate'] as Role[]) {
		const k = ROLE_KEYS[role];
		const S = v[k.statement as ValueKey];
		const L = v[k.lock as ValueKey];
		const label = ROLE_LABEL[role];
		if (S > 0 && L > 0 && L >= S) {
			out.push({ level: 'risk', role, text: `${label}: lock_timeout (${f(L)}) is not below statement_timeout (${f(S)}). The Postgres docs call that pointless: statement_timeout always fires first.` });
		}
		if (L === 0) {
			out.push({
				level: role === 'migrate' ? 'risk' : 'info',
				role,
				text:
					role === 'migrate'
						? 'Migrations: lock_timeout is off. A migration can wait for its lock indefinitely while every query on the table queues behind it.'
						: `${label}: lock_timeout is off, so lock waits are bounded only by statement_timeout${S === 0 ? ', which is off too' : ` (${f(S)})`}.`,
			});
		}
		if (pg17 && k.tx) {
			const T = v[k.tx];
			const I = v[k.idle as ValueKey];
			if (T > 0 && ((S > 0 && T <= S) || (I > 0 && T <= I))) {
				out.push({ level: 'warn', role, text: `${label}: transaction_timeout (${f(T)}) is not longer than ${S > 0 && T <= S ? 'statement_timeout' : 'idle_in_transaction_session_timeout'}, so Postgres ignores the longer setting.` });
			}
		}
	}
	const deadline = p.req * 1000;
	if (v.wS === 0) out.push({ level: 'risk', role: 'web', text: 'Web requests: statement_timeout is off. A runaway query keeps its connection and its locks after the request has given up.' });
	else {
		if (v.wS > deadline) out.push({ level: 'risk', role: 'web', text: `Web requests: statement_timeout (${f(v.wS)}) is longer than the ${f(deadline)} request deadline, so Postgres keeps working after the client has gone.` });
		if (v.wS <= p.webP99) out.push({ level: 'risk', role: 'web', text: `Web requests: statement_timeout (${f(v.wS)}) is at or below your p99 query time (${f(p.webP99)}): at least 1 in 100 normal queries would be cancelled.` });
		else if (v.wS < 3 * p.webP99) out.push({ level: 'warn', role: 'web', text: `Web requests: statement_timeout (${f(v.wS)}) is under 3 × your p99 query time, which leaves little margin for a slow day.` });
	}
	if (v.jS > 0 && v.jS <= p.jobP99) out.push({ level: 'risk', role: 'jobs', text: `Background jobs: statement_timeout (${f(v.jS)}) is at or below your p99 job query time (${f(p.jobP99)}), so normal jobs would fail and retry.` });
	if (v.wI === 0) out.push({ level: 'warn', role: 'web', text: 'Web requests: idle_in_transaction_session_timeout is off. An abandoned transaction keeps its locks and stops vacuum from cleaning up recently dead rows.' });
	if (v.mL > 0 && v.wL > 0 && v.mL > v.wL) out.push({ level: 'warn', role: 'migrate', text: `Migrations: lock_timeout (${f(v.mL)}) is longer than the web lock_timeout (${f(v.wL)}). Web queries queued behind a waiting migration can time out before it gives up.` });
	if (!pg17) out.push({ level: 'info', role: 'all', text: 'transaction_timeout exists only in PostgreSQL 17 and later, so it is left out of the output.' });
	return out;
}

const q = (ms: number) => (ms === 0 ? '0' : `'${formatDuration(ms)}'`);

export function databaseYml(x: Parsed): string {
	const v = x.values;
	const pg17 = x.profile.pg === '17';
	const env = (name: string, ms: number) => `<%= ENV.fetch("${name}", "${formatDuration(ms)}") %>`;
	const lines = [
		'# config/database.yml: Rails sends each variable as SET SESSION when it opens a connection.',
		'# Defaults are the web values; set the PG_* variables per process type (below).',
		'production:',
		'  # ...adapter, database, pool...',
		'  variables:',
		`    statement_timeout: ${env('PG_STATEMENT_TIMEOUT', v.wS)}`,
		`    lock_timeout: ${env('PG_LOCK_TIMEOUT', v.wL)}`,
		`    idle_in_transaction_session_timeout: ${env('PG_IDLE_IN_TRANSACTION_TIMEOUT', v.wI)}`,
	];
	if (pg17) lines.push(`    transaction_timeout: ${env('PG_TRANSACTION_TIMEOUT', v.wT)}`);
	const f = formatDuration;
	const envLine = (vals: [string, number][]) => vals.map(([n, ms]) => `${n}=${f(ms)}`).join(' ');
	lines.push(
		'',
		'# Web (Puma):',
		`#   ${envLine([['PG_STATEMENT_TIMEOUT', v.wS], ['PG_LOCK_TIMEOUT', v.wL], ['PG_IDLE_IN_TRANSACTION_TIMEOUT', v.wI], ...(pg17 ? ([['PG_TRANSACTION_TIMEOUT', v.wT]] as [string, number][]) : [])])}`,
		'# Background jobs:',
		`#   ${envLine([['PG_STATEMENT_TIMEOUT', v.jS], ['PG_LOCK_TIMEOUT', v.jL], ['PG_IDLE_IN_TRANSACTION_TIMEOUT', v.jI], ...(pg17 ? ([['PG_TRANSACTION_TIMEOUT', v.jT]] as [string, number][]) : [])])}`,
		'# Migrations (bin/rails db:migrate):',
		`#   ${envLine([['PG_STATEMENT_TIMEOUT', v.mS], ['PG_LOCK_TIMEOUT', v.mL], ...(pg17 ? ([['PG_TRANSACTION_TIMEOUT', 0]] as [string, number][]) : [])])}`,
	);
	return lines.join('\n');
}

export function alterRoles(x: Parsed): string {
	const v = x.values;
	const pg17 = x.profile.pg === '17';
	const role = (name: string, pairs: [Param, number][]) => pairs.filter(([p]) => pg17 || p !== 'tx').map(([p, ms]) => `ALTER ROLE ${name} SET ${PG_NAME[p]} = ${q(ms)};`);
	return [
		'-- Session defaults per database role, applied at login. Rename the roles to yours.',
		'-- Values sent by Rails (database.yml variables:) are SET after login and win over these.',
		...role('app_web', [['statement', v.wS], ['lock', v.wL], ['idle', v.wI], ['tx', v.wT]]),
		'',
		...role('app_jobs', [['statement', v.jS], ['lock', v.jL], ['idle', v.jI], ['tx', v.jT]]),
		'',
		...role('app_migrate', [['statement', v.mS], ['lock', v.mL], ['tx', 0]]),
	].join('\n');
}

export function migrationSnippet(x: Parsed): string {
	const v = x.values;
	const lock = formatDuration(v.mL);
	const stmt = v.mS === 0 ? '0' : `'${formatDuration(v.mS)}'`;
	return [
		'# A normal (transactional) migration: SET LOCAL lasts until its transaction ends.',
		'class AddStatusToOrders < ActiveRecord::Migration[7.1]',
		'  def up',
		`    execute "SET LOCAL lock_timeout = '${lock}'"`,
		`    execute "SET LOCAL statement_timeout = ${stmt}"`,
		'    add_column :orders, :status, :string',
		'  end',
		'',
		'  def down',
		'    remove_column :orders, :status',
		'  end',
		'end',
		'',
		'# With disable_ddl_transaction! there is no transaction, and SET LOCAL does nothing',
		'# (Postgres only warns). Use SET, then put the previous value back.',
		'class AddIndexOnOrdersStatus < ActiveRecord::Migration[7.1]',
		'  disable_ddl_transaction!',
		'',
		'  def up',
		'    old_lock = select_value("SHOW lock_timeout")',
		'    old_statement = select_value("SHOW statement_timeout")',
		`    execute "SET lock_timeout = '${lock}'"`,
		`    execute "SET statement_timeout = ${stmt}"`,
		'    add_index :orders, :status, algorithm: :concurrently',
		'  ensure',
		`    execute "SET lock_timeout = '#{old_lock}'" if old_lock`,
		`    execute "SET statement_timeout = '#{old_statement}'" if old_statement`,
		'  end',
		'',
		'  def down',
		'    remove_index :orders, :status, algorithm: :concurrently',
		'  end',
		'end',
	].join('\n');
}

export interface Report {
	findings: Finding[];
	risk: boolean;
	cta: boolean;
	tone: 'ok' | 'risk';
	verdictWord: string;
	verdict: string;
	yml: string;
	sql: string;
	migration: string;
	plainText: string;
}

export function buildReport(x: Parsed): Report {
	const findings = check(x);
	const risks = findings.filter((f) => f.level === 'risk').length;
	const warns = findings.filter((f) => f.level === 'warn').length;
	const risk = risks > 0;
	const verdictWord = risk ? 'Fix' : warns ? 'Review' : 'Consistent';
	const verdict = risk
		? `${risks} setting${risks === 1 ? '' : 's'} would not work as intended. Details below.`
		: warns
			? `The values work together, with ${warns} point${warns === 1 ? '' : 's'} to review.`
			: 'No conflicts found between these values and your profile.';
	const yml = databaseYml(x);
	const sql = alterRoles(x);
	const migration = migrationSnippet(x);
	return {
		findings,
		risk,
		cta: risk,
		tone: risk ? 'risk' : 'ok',
		verdictWord,
		verdict,
		yml,
		sql,
		migration,
		plainText: [verdict, ...findings.map((f) => `- ${f.text}`), '', yml, '', sql, '', migration].join('\n'),
	};
}

export function toHashState(x: Parsed): Record<string, string | number> {
	const out: Record<string, string | number> = { pg: x.profile.pg, req: x.profile.req, webP99: x.profile.webP99, jobP99: x.profile.jobP99 };
	for (const k of VALUE_KEYS) out[k] = formatDuration(x.values[k]);
	return out;
}
