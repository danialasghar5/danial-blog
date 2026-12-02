import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { parseJson, type JsonNode } from './parse.ts';
import { toRuby, rubyString, rubyKey } from './ruby.ts';

const tree = (text: string): JsonNode => {
	const r = parseJson(text);
	if (!r.ok) throw new Error(r.error.message);
	return r.value;
};

const ORDER = '{"order":{"id":10482,"my-key":"x","paid":true,"coupon":null,"items":[{"sku":"BK-101","qty":2}],"tags":[]}}';

test('symbol keys: bare where Ruby allows it, quoted otherwise; nil/true/false; nested indentation', () => {
	assert.equal(
		toRuby(tree(ORDER), 'symbol'),
		[
			'{',
			'  order: {',
			'    id: 10482,',
			'    "my-key": "x",',
			'    paid: true,',
			'    coupon: nil,',
			'    items: [',
			'      {',
			'        sku: "BK-101",',
			'        qty: 2',
			'      }',
			'    ],',
			'    tags: []',
			'  }',
			'}',
		].join('\n'),
	);
});

test('string keys use =>', () => {
	assert.equal(toRuby(tree('{"name":"x","n":[1,{}]}'), 'string'), '{\n  "name" => "x",\n  "n" => [\n    1,\n    {}\n  ]\n}');
});

test('which keys can be bare symbols', () => {
	for (const k of ['name', '_id', 'Name', 'a1', 'valid?', 'save!', 'if', 'nil']) assert.equal(rubyKey(k, 'symbol'), `${k}: `);
	for (const k of ['my-key', '1st', '', 'a b', 'a.b', 'a?b', 'é', 'a=', '@x']) assert.equal(rubyKey(k, 'symbol'), `${rubyString(k)}: `);
});

test('numbers stay exactly as written (big integers, decimals, exponents)', () => {
	assert.equal(toRuby(tree('[12345678901234567890,-9007199254740993,19.90,1E+5,1.5e-3,-0]'), 'symbol'), '[\n  12345678901234567890,\n  -9007199254740993,\n  19.90,\n  1E+5,\n  1.5e-3,\n  -0\n]');
});

test('Ruby string escapes: quotes, backslashes, control characters, interpolation, separators, lone surrogates', () => {
	const c = String.fromCharCode;
	assert.equal(rubyString('say "hi" \\ path'), '"say \\"hi\\" \\\\ path"');
	assert.equal(rubyString('#{x} #$y #@z # ok'), '"\\#{x} \\#$y \\#@z # ok"');
	assert.equal(rubyString('a\nb\tc\rd' + c(8) + c(12) + c(7) + c(11) + c(27)), '"a\\nb\\tc\\rd\\b\\f\\a\\v\\e"');
	assert.equal(rubyString(c(0) + c(1) + c(0x7f)), '"\\u0000\\u0001\\u007F"');
	assert.equal(rubyString(c(0x2028) + c(0x2029)), '"\\u2028\\u2029"');
	assert.equal(rubyString('é 😀'), '"é 😀"');
	assert.equal(rubyString(c(0xd800) + 'x' + c(0xdc00)), '"\\uFFFDx\\uFFFD"');
});

test('duplicate keys: first position, last value (what JSON.parse builds)', () => {
	assert.equal(toRuby(tree('{"a":1,"b":2,"a":3}'), 'string'), '{\n  "a" => 3,\n  "b" => 2\n}');
});

test('scalars at the top level', () => {
	assert.equal(toRuby(tree('null'), 'symbol'), 'nil');
	assert.equal(toRuby(tree('"x"'), 'symbol'), '"x"');
	assert.equal(toRuby(tree('{}'), 'symbol'), '{}');
});

// Oracle: real Ruby, when installed. The generated literal must equal JSON.parse(text) with
// string keys and JSON.parse(text, symbolize_names: true) with symbol keys.
const hasRuby = spawnSync('ruby', ['-rjson', '-e', 'exit 0']).status === 0;

test('Ruby reads the output back as JSON.parse would', { skip: hasRuby ? false : 'ruby is not installed' }, () => {
	const c = String.fromCharCode;
	const samples = [
		ORDER,
		'{"id":12345678901234567890,"price":19.9,"e":1E+5,"neg":-0,"list":[[],{},[1,[2,[3]]]]}',
		'{"weird keys":1,"my-key":2,"valid?":3,"save!":4,"if":5,"Name":6,"":7,"1st":8,"é":9}',
		JSON.stringify({ s: 'say "hi" \\ #{x} #$y #@z\n\t' + c(1) + c(0x7f) + c(0x2028) + ' é 😀' }),
		'{"a":1,"b":2,"a":3}',
		'[true,false,null,"x"]',
	];
	const script = [
		'require "json"',
		'data = JSON.parse(STDIN.read)',
		'ok = data.all? { |row| Object.new.instance_eval(row["ruby"]) == JSON.parse(row["json"], symbolize_names: row["sym"]) }',
		'print(ok ? "ok" : "mismatch")',
	].join('\n');
	const rows = samples.flatMap((json) => [
		{ json, sym: true, ruby: toRuby(tree(json), 'symbol') },
		{ json, sym: false, ruby: toRuby(tree(json), 'string') },
	]);
	const run = spawnSync('ruby', ['-W0', '-e', script], { input: JSON.stringify(rows), encoding: 'utf8' });
	assert.equal(run.stderr, '');
	assert.equal(run.stdout, 'ok');
});
