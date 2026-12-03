import { test } from 'node:test';
import assert from 'node:assert/strict';
import { processJson, utf8Bytes, MAX_BYTES, WORKER_BYTES, type JsonOptions } from './process.ts';
import { shareState, readShareHash, MAX_SHARED_JSON } from './state.ts';
import { encodeHashState } from '../_shared/hash-state.ts';

const OPTS: JsonOptions = { indent: '2', sortKeys: false, rubyKeys: 'symbol' };
const BAD_OUTPUT = /NaN|Infinity|undefined|\[object /;

test('a valid document: output, Ruby, counts and sizes', () => {
	const r = processJson('{"b":[1,2],"a":{"x":null}}', { indent: '4', sortKeys: true, rubyKeys: 'string' });
	assert.equal(r.ok, true);
	if (!r.ok) return;
	assert.equal(r.output, '{\n    "a": {\n        "x": null\n    },\n    "b": [\n        1,\n        2\n    ]\n}');
	assert.equal(r.ruby, '{\n  "a" => {\n    "x" => nil\n  },\n  "b" => [\n    1,\n    2\n  ]\n}');
	assert.deepEqual(r.counts, { objects: 2, arrays: 1, keys: 3, leaves: 3 });
	assert.equal(r.inputBytes, 26);
	assert.equal(r.outputBytes, utf8Bytes(r.output));
	assert.deepEqual(r.warnings, []);
});

test('Ruby output is skipped when not requested', () => {
	const r = processJson('[1]', { ...OPTS, rubyKeys: null });
	assert.equal(r.ok && r.ruby, null);
});

test('errors carry line, column, the surrounding text, and where the position came from', () => {
	const text = '{\n  "name": "Ada",\n  "tags": ["a", "b",],\n}';
	const r = processJson(text, OPTS);
	assert.equal(r.ok, false);
	if (r.ok) return;
	assert.equal(r.error.line, 3);
	assert.equal(r.error.column, 21);
	assert.equal(r.error.context.line, '  "tags": ["a", "b",],');
	assert.equal(r.error.context.line[r.error.context.caret], ']');
	assert.match(r.error.message, /trailing comma/);
	assert.equal(r.error.source, 'scanner'); // V8 gives no position for "Unexpected token ']'"

	const r2 = processJson('{"a":1', OPTS);
	assert.equal(!r2.ok && r2.error.source, 'engine');
	assert.equal(!r2.ok && r2.error.column, 7);
});

test('warnings are explained with line numbers and capped', () => {
	const r = processJson('{\n"id": 12345678901234567890\n}', OPTS);
	assert.equal(r.ok, true);
	if (!r.ok) return;
	assert.equal(r.warnings.length, 1);
	assert.match(r.warnings[0], /^Line 2: 12345678901234567890 is larger than 2\^53/);
	assert.match(r.warnings[0], /round it to 12345678901234567000/);
	const many = processJson('[' + Array.from({ length: 30 }, () => '9007199254740993').join(',') + ']', OPTS);
	assert.equal(many.ok && many.warnings.length, 21);
	assert.equal(many.ok && many.warnings[20], '…and 10 more like these.');
});

test('UTF-8 byte counting', () => {
	assert.equal(utf8Bytes('a'), 1);
	assert.equal(utf8Bytes('é'), 2);
	assert.equal(utf8Bytes('日'), 3);
	assert.equal(utf8Bytes('😀'), 4);
	assert.equal(utf8Bytes('a😀é'), new TextEncoder().encode('a😀é').length);
});

test('size limits: just over 5 MB is rejected; a 4.9 MB document is processed', () => {
	assert.equal(WORKER_BYTES, 1_000_000);
	const over = processJson(' '.repeat(MAX_BYTES + 1), OPTS);
	assert.equal(over.ok, false);
	if (!over.ok) assert.equal(over.error.message, 'The input is 5,000,001 bytes; the limit is 5,000,000 bytes (5 MB).');

	const row = '{"id":123456,"name":"customer name","email":"someone@example.com","active":true,"score":12.5,"tags":["a","b"]}';
	const count = Math.floor(4_900_000 / (row.length + 1));
	const big = '[' + Array.from({ length: count }, () => row).join(',') + ']';
	assert.ok(utf8Bytes(big) > 4_800_000 && utf8Bytes(big) <= MAX_BYTES);
	const started = performance.now();
	const r = processJson(big, { indent: '2', sortKeys: true, rubyKeys: 'symbol' });
	const ms = performance.now() - started;
	assert.equal(r.ok, true);
	if (r.ok) {
		assert.equal(r.counts.objects, count);
		assert.equal(r.output, JSON.stringify(JSON.parse(big), (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v), 2));
	}
	assert.ok(ms < 10_000, `took ${ms} ms`); // the worker's timeout
});

test('no output path shows NaN, Infinity or undefined', () => {
	// The input text itself may contain these words; the tool must never add them.
	for (const text of ['[1e400]', '{"x":-0}', '[]', 'null', '{"a":1,}', '', '[NaN]', '[undefined]', '{"a":1', '[9007199254740993]']) {
		const r = processJson(text, OPTS);
		if (r.ok) {
			assert.doesNotMatch(r.output + (r.ruby ?? ''), BAD_OUTPUT, text);
			for (const w of r.warnings) assert.doesNotMatch(w.replace('as Infinity', ''), BAD_OUTPUT, text);
		} else {
			assert.ok(Number.isInteger(r.error.line) && Number.isInteger(r.error.column), text);
			assert.doesNotMatch(r.error.message.replace(/'(undefined|NaN)'|no NaN|no Infinity/g, ''), BAD_OUTPUT, text);
		}
	}
});

// --- Share links -------------------------------------------------------------------------

test('share link: options always; the JSON only when it is 1,500 characters or fewer', () => {
	const opts = { indent: 'tab', sort: true, keys: 'string', view: 'ruby' } as const;
	const small = shareState(opts, '{"a":1}');
	assert.equal(small.includesJson, true);
	const hash = encodeHashState(small.state);
	assert.ok(hash);
	const back = readShareHash(hash as string);
	assert.deepEqual(back, { options: { indent: 'tab', sort: true, keys: 'string', view: 'ruby' }, json: '{"a":1}', dropped: [] });

	const long = JSON.stringify({ text: 'x'.repeat(MAX_SHARED_JSON) });
	const big = shareState(opts, long);
	assert.equal(big.includesJson, false);
	assert.equal(big.state.json, undefined);

	// Short enough in characters but too long once URL-encoded: options only.
	const dense = JSON.stringify(Array.from({ length: 140 }, () => '"é"')).slice(0, MAX_SHARED_JSON);
	assert.ok(dense.length <= MAX_SHARED_JSON);
	const denseState = shareState(opts, dense);
	assert.equal(denseState.includesJson, false);
	assert.ok(encodeHashState(denseState.state));
});

test('share link: invalid values are dropped and named', () => {
	const back = readShareHash('#v=1&indent=8&sort=yes&keys=symbol&view=tree&json=%7Bbad&extra=1');
	assert.deepEqual(back, { options: { keys: 'symbol', view: 'tree' }, dropped: ['indent', 'sort', 'json'] });
	assert.equal(readShareHash('#v=2&indent=2'), null);
	assert.equal(readShareHash(''), null);
});
