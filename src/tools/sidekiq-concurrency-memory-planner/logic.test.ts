import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, HASH_KEYS, explain, headline, parseInput, plainText, plan, renderConfig, sanitizeShared, toHashState, type Inputs, type RawInput } from './logic.ts';
import { decodeHashState, encodeHashState } from '../_shared/hash-state.ts';

const inputs = (o: Partial<RawInput> = {}): Inputs => {
	const r = parseInput({ ...DEFAULTS, ...o });
	if (!r.ok) assert.fail(JSON.stringify(r.errors));
	return r.value;
};
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

// Hand-computed: per process = 350 + 10 × 15 = 500 MB; usable = 2048 × 0.8 = 1,638.4 MB.
test('oracle: defaults, one process — 500 of 1,638.4 MB, 85 threads fit, 30 connections', () => {
	const p = plan(inputs());
	assert.equal(p.perProcessMB, 500);
	near(p.usableMB, 1638.4);
	assert.equal(p.processes, 1);
	assert.equal(p.memUsedMB, 500);
	near(p.memRatio, 500 / 1638.4);
	assert.equal(p.memVerdict, 'OK');
	assert.equal(p.maxThreads, 85); // floor((1638.4 − 350) / 15) = floor(85.89)
	assert.equal(p.dbConnections, 30); // 3 containers × 1 × 10
	assert.equal(p.idleCores, 1);
	assert.equal(p.cta, false);
});

test('oracle: several processes — CPU limits to 2 (memory allows 3), 31 threads fit, 60 connections', () => {
	const p = plan(inputs({ multi: 'true' }));
	assert.equal(p.byCpu, 2);
	assert.equal(p.byMemory, 3); // floor(1638.4 / 500)
	assert.equal(p.processes, 2);
	assert.equal(p.memUsedMB, 1000);
	assert.equal(p.maxThreads, 31); // floor((819.2 − 350) / 15) = floor(31.28)
	assert.equal(p.dbConnections, 60);
	assert.equal(p.memoryBound, false);
	assert.match(renderConfig(inputs({ multi: 'true' }), p), /SIDEKIQ_COUNT=2/);
	assert.match(renderConfig(inputs({ multi: 'true' }), p), /SIDEKIQ_MAXMEM_MB=819 /);
});

test('oracle: concurrency 25 with two processes is Tight (1,450 of 1,638.4 MB = 88.5%)', () => {
	const p = plan(inputs({ multi: 'true', concurrency: '25' }));
	assert.equal(p.perProcessMB, 725);
	assert.equal(p.processes, 2);
	assert.equal(p.memUsedMB, 1450);
	assert.equal(p.memVerdict, 'Tight');
	assert.equal(p.cta, true);
	assert.match(headline(inputs({ multi: 'true', concurrency: '25' }), p), /89%/);
});

test('memory-bound: 1 GB and 4 CPUs fit one 500 MB process; 3 cores idle; CTA', () => {
	const i = inputs({ memLimit: '1024', cpus: '4', multi: 'true' });
	const p = plan(i);
	assert.equal(p.byMemory, 1); // floor(819.2 / 500)
	assert.equal(p.processes, 1);
	assert.equal(p.memoryBound, true);
	assert.equal(p.idleCores, 3);
	assert.equal(p.cta, true);
	assert.match(headline(i, p), /3 cores of 4 cannot run Ruby/);
});

test('over the hard limit vs over the headroom line', () => {
	const over = plan(inputs({ baseline: '3000' }));
	assert.equal(over.overLimit, true);
	assert.equal(over.memVerdict, 'Risk');
	assert.equal(over.state, 'Risk');
	assert.equal(over.maxThreads, 0);
	const head = plan(inputs({ baseline: '1550' })); // 1,700 MB: above 1,638.4 usable, below 2,048
	assert.equal(head.overLimit, false);
	assert.equal(head.memVerdict, 'Risk');
	assert.match(headline(inputs({ baseline: '1550' }), head), /left after headroom/);
});

test('fractional CPUs and zero per-thread memory', () => {
	const i = inputs({ cpus: '0.5', perThread: '0' });
	const p = plan(i);
	assert.equal(p.byCpu, 1);
	assert.equal(p.rubyCores, 0.5);
	assert.equal(p.maxThreads, null);
	assert.ok(explain(i, p).some((l) => /throttled/.test(l)));
});

test('validation: ranges, whole numbers, booleans; concurrency above 50 warns', () => {
	const bad = (o: Partial<RawInput>, field: string) => {
		const r = parseInput({ ...DEFAULTS, ...o });
		assert.equal(r.ok, false);
		if (!r.ok) assert.ok(r.errors.some((e) => e.field === field), JSON.stringify(r.errors));
	};
	bad({ memLimit: '64' }, 'memLimit');
	bad({ cpus: '0' }, 'cpus');
	bad({ concurrency: '2.5' }, 'concurrency');
	bad({ concurrency: '0' }, 'concurrency');
	bad({ headroom: '60' }, 'headroom');
	bad({ containers: '' }, 'containers');
	bad({ multi: 'yes' }, 'multi');
	bad({ baseline: 'NaN' }, 'baseline');
	const w = parseInput({ ...DEFAULTS, concurrency: '60' });
	assert.ok(w.ok && w.warnings.length === 1);
	assert.equal(plan(inputs({ concurrency: '60' })).cta, true);
});

test('text output never shows NaN, Infinity or undefined', () => {
	for (const o of [{}, { multi: 'true' }, { baseline: '3000' }, { perThread: '0' }, { cpus: '0.1', containers: '1' }] as Partial<RawInput>[]) {
		const i = inputs(o);
		assert.doesNotMatch(plainText(i, plan(i)), /NaN|Infinity|undefined/);
	}
});

test('share link round-trips exactly; invalid values are dropped and reported', () => {
	const i = inputs({ memLimit: '4096', cpus: '1.5', concurrency: '20', multi: 'true' });
	const hash = encodeHashState(toHashState(i)) as string;
	const back = decodeHashState(hash, HASH_KEYS) as Record<string, string>;
	const { raw, dropped } = sanitizeShared(back);
	assert.deepEqual(dropped, []);
	assert.deepEqual(inputs(raw), i);
	const bad = sanitizeShared({ memLimit: '1e9', cpus: '2', multi: 'maybe', concurrency: '<b>' });
	assert.deepEqual(bad.raw, { cpus: '2' });
	assert.deepEqual(bad.dropped.sort(), ['concurrency', 'memLimit', 'multi']);
});
