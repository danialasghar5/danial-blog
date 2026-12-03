import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseJson, type JsonNode } from './parse.ts';
import { formatJson, sortKeys, compareCodePoints, indentUnit, countNodes } from './format.ts';

const tree = (text: string): JsonNode => {
	const r = parseJson(text);
	if (!r.ok) throw new Error(r.error.message);
	return r.value;
};

// Oracle: JSON.stringify(JSON.parse(x), null, indent). These samples avoid integer-like keys
// (JSON.parse reorders them), escapes JSON.stringify rewrites, and numbers it respells.
const SAMPLES = [
	'{"order":{"id":10482,"status":"paid","total":"149.90","customer":{"name":"Ada","vip":true},"items":[{"sku":"BK-101","qty":2},{"sku":"MUG-7","qty":1}],"coupon":null}}',
	'[]',
	'{}',
	'[[],{},[[]],{"a":{}}]',
	'"just a string"',
	'42',
	'-1.5',
	'true',
	'null',
	'[1,"two",false,null,{"three":[3]}]',
	'  {\n\t"spaced" :  [ 1 , 2 ] ,"nested":{ "deep":{"deeper":["x"]}} }  ',
	'{"unicode":"é ü 日本 😀","quote":"say \\"hi\\"","slash":"a\\\\b"}',
];

test('formatting matches JSON.stringify for 2 spaces, 4 spaces, tabs and minified', () => {
	for (const s of SAMPLES) {
		const t = tree(s);
		const v = JSON.parse(s);
		assert.equal(formatJson(t, indentUnit('2')), JSON.stringify(v, null, 2), s);
		assert.equal(formatJson(t, indentUnit('4')), JSON.stringify(v, null, 4), s);
		assert.equal(formatJson(t, indentUnit('tab')), JSON.stringify(v, null, '\t'), s);
		assert.equal(formatJson(t, indentUnit('min')), JSON.stringify(v), s);
	}
});

test('numbers and string escapes are written back exactly as typed', () => {
	const src = '{"id":12345678901234567890,"price":19.90,"e":1E+5,"z":-0,"s":"\\u00e9\\/"}';
	assert.equal(formatJson(tree(src), null), src);
	// JSON.stringify(JSON.parse(src)) would lose all of these:
	assert.notEqual(JSON.stringify(JSON.parse(src)), src);
	assert.equal(
		formatJson(tree(src), '  '),
		'{\n  "id": 12345678901234567890,\n  "price": 19.90,\n  "e": 1E+5,\n  "z": -0,\n  "s": "\\u00e9\\/"\n}',
	);
});

test('integer-like keys keep their written order (JSON.parse would move them first)', () => {
	assert.equal(formatJson(tree('{"b":1,"10":2,"a":3,"2":4}'), null), '{"b":1,"10":2,"a":3,"2":4}');
});

test('formatting is idempotent and minify → format → minify round-trips', () => {
	for (const s of SAMPLES) {
		const once = formatJson(tree(s), '  ');
		assert.equal(formatJson(tree(once), '  '), once);
		const min = formatJson(tree(s), null);
		assert.equal(formatJson(tree(formatJson(tree(min), '\t')), null), min);
	}
});

test('sort keys: recursive, inside arrays too, and stable for duplicates', () => {
	const t = sortKeys(tree('{"b":{"z":1,"a":2},"a":[{"y":1,"x":2}],"c":1,"b":0}'));
	assert.equal(formatJson(t, null), '{"a":[{"x":2,"y":1}],"b":{"a":2,"z":1},"b":0,"c":1}');
});

test('sort keys matches a reference sort on a larger sample', () => {
	const obj: Record<string, unknown> = {};
	const keys = ['delta', 'Alpha', 'alpha', '_x', 'a1', 'a10', 'a2', 'Zed', 'zed', 'émile', 'e'];
	for (const k of keys) obj[k] = { [k + 'b']: 1, [k + 'a']: [k] };
	const sorted = formatJson(sortKeys(tree(JSON.stringify(obj))), null);
	const ref = (v: unknown): unknown => {
		if (Array.isArray(v)) return v.map(ref);
		if (v && typeof v === 'object') {
			const out: Record<string, unknown> = {};
			for (const k of Object.keys(v).sort()) out[k] = ref((v as Record<string, unknown>)[k]);
			return out;
		}
		return v;
	};
	assert.equal(sorted, JSON.stringify(ref(obj)));
	assert.ok(sorted.indexOf('"Alpha"') < sorted.indexOf('"Zed"') && sorted.indexOf('"Zed"') < sorted.indexOf('"_x"') && sorted.indexOf('"zed"') < sorted.indexOf('"émile"'));
});

test('code point order puts emoji after U+E000–U+FFFF (Ruby byte order), unlike UTF-16 order', () => {
	const emoji = String.fromCodePoint(0x1f600);
	const privateUse = String.fromCharCode(0xff21); // fullwidth A
	assert.ok(compareCodePoints(emoji, privateUse) > 0);
	assert.ok(emoji < privateUse); // JavaScript's default comparison says the opposite
	assert.ok(compareCodePoints('a', 'ab') < 0);
	assert.equal(compareCodePoints('same', 'same'), 0);
});

test('node counts', () => {
	assert.deepEqual(countNodes(tree('{"a":[1,2,{"b":null}],"c":"x"}')), { objects: 2, arrays: 1, keys: 3, leaves: 4 });
});
