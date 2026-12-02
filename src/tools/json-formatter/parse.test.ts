import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseJson, locate, positionFromEngineMessage, engineErrorOffset, errorContext, offsetOf, linesOf, significantDigits, MAX_DEPTH } from './parse.ts';

const c = String.fromCharCode;

// Invalid inputs. For each, the scanner's offset must equal the offset JSON.parse reports
// (when its message has one), so the caret lands on the same character either way.
const INVALID: [string, RegExp][] = [
	['{"a":1,}', /trailing comma/],
	['{"a":1', /ends too early/],
	['[1,2', /ends too early/],
	['{"a" 1}', /expected ':'/],
	['{\n  "a": tru\n}', /expected 'true'/],
	['"abc', /never closed/],
	['[1] x', /after the end of the JSON value/],
	['{a:1}', /double quotes/],
	['"a\tb"', /Unescaped a tab/],
	['01', /leading zeros/],
	['-', /minus sign/],
	['{"a":1}}', /after the end/],
	['[\n1,\n2,,\n3]', /Unexpected ','/],
	['"\\x"', /Invalid escape \\x/],
	['"\\u12G4"', /four hex digits/],
	['1.', /decimal point/],
	['1.e5', /decimal point/],
	['1e', /exponent/],
	['1e+', /exponent/],
	['{"a":1}\r{', /after the end/],
	['[1,\r2,]', /trailing comma/],
	['[1,\r\n2,]', /trailing comma/],
	['é', /Unexpected 'é'/],
	['nul', /ends too early/],
	['[true false]', /expected ',' or '\]'/],
	['{"a":1 "b":2}', /expected ',' or '\}'/],
	['{"a"}', /expected ':'/],
	['[1,]', /trailing comma/],
	['{,}', /expected a property name or '\}'/],
	['[,1]', /Unexpected ','/],
	['{"a":}', /expected a value after the colon/],
	['//x\n{}', /Comments are not allowed/],
	['{"a":01}', /leading zeros/],
	['-01', /leading zeros/],
	['[-]', /minus sign/],
	['"a\\', /never closed/],
	['[NaN]', /no NaN/],
	['{"x":undefined}', /'undefined' is not a JSON value/],
	['{"a":"b\nc"}', /Unescaped a line break/],
	['"' + c(0) + '"', /control character U\+0000/],
	['[1,2\n,3', /ends too early/],
	['  [1]  x', /after the end/],
	["{'a':1}", /single quotes/],
	['{"ok": True}', /lowercase 'true'/],
	['{"ok": None}', /'null'/],
	['{"a":' + c(0xa0) + '1}', /space character/],
	['{' + c(0x201c) + 'a' + c(0x201d) + ':1}', /curly quote/],
	['[1 2]', /expected ',' or '\]'/],
	['{"a":1,"b"', /ends too early/],
	['{"a":[1,{"b":2]}', /expected ',' or '\}'/],
];

test('every invalid input is rejected with a clear message', () => {
	for (const [text, message] of INVALID) {
		const r = parseJson(text);
		assert.equal(r.ok, false, JSON.stringify(text));
		if (!r.ok) assert.match(r.error.message, message, JSON.stringify(text));
	}
});

test('the scanner points at the same character as JSON.parse (when JSON.parse names a position)', () => {
	let compared = 0;
	for (const [text] of INVALID) {
		assert.throws(() => JSON.parse(text), undefined, `JSON.parse should reject ${JSON.stringify(text)}`);
		const engine = engineErrorOffset(text);
		const r = parseJson(text);
		if (engine === null || r.ok) continue;
		assert.equal(r.error.offset, engine, `offset for ${JSON.stringify(text)}`);
		compared++;
	}
	assert.ok(compared >= 30, `compared ${compared}`);
});

test('V8 message format with position, line and column', () => {
	const text = '{"a":1';
	const msg = "Expected ',' or '}' after property value in JSON at position 6 (line 1 column 7)";
	assert.equal(positionFromEngineMessage(msg, text), 6);
});

test('V8 message format with no position falls back to the scanner', () => {
	const text = '[NaN]';
	assert.equal(positionFromEngineMessage(`Unexpected token 'N', "[NaN]" is not valid JSON`, text), null);
	const r = parseJson(text);
	assert.equal(r.ok, false);
	if (!r.ok) assert.equal(r.error.offset, 1);
});

test('end-of-input messages (V8, Safari, Firefox) map to the end of the text', () => {
	assert.equal(positionFromEngineMessage('Unexpected end of JSON input', '{"a":'), 5);
	assert.equal(positionFromEngineMessage('JSON Parse error: Unexpected EOF', '[1'), 2);
	assert.equal(positionFromEngineMessage('JSON.parse: unexpected end of data at line 1 column 3 of the JSON data', '[1'), 2);
});

test('older V8 and Firefox formats', () => {
	assert.equal(positionFromEngineMessage('Unexpected token } in JSON at position 7', '{"a":1,}'), 7);
	const text = '{\n  "a": 1,\n}';
	assert.equal(positionFromEngineMessage('JSON.parse: expected double-quoted property name at line 3 column 1 of the JSON data', text), text.length - 1);
	assert.equal(positionFromEngineMessage('at position 999', 'short'), null);
});

test('the engine reports the position this runtime gives, as line and column too', () => {
	// The live message's "(line L column C)" must agree with locate() on the same offset.
	for (const text of ['{\n  "a": 1,\n}', '[1,\n2\n,,]', '{"a":1}\r{', '[\r\n1,\r\n2 3]', '\n\n  {"x": 01}']) {
		let message = '';
		try {
			JSON.parse(text);
		} catch (e) {
			message = (e as Error).message;
		}
		const m = /line (\d+) column (\d+)/.exec(message);
		if (!m) continue;
		const offset = positionFromEngineMessage(message, text);
		assert.notEqual(offset, null);
		const loc = locate(text, offset as number);
		assert.deepEqual([loc.line, loc.column], [Number(m[1]), Number(m[2])], JSON.stringify(text));
	}
});

test('locate and offsetOf: \\n, \\r\\n and a lone \\r each end a line', () => {
	const text = 'ab\ncd\r\nef\rgh';
	assert.deepEqual(locate(text, 0), { offset: 0, line: 1, column: 1 });
	assert.deepEqual(locate(text, 4), { offset: 4, line: 2, column: 2 });
	assert.deepEqual(locate(text, 7), { offset: 7, line: 3, column: 1 });
	assert.deepEqual(locate(text, 11), { offset: 11, line: 4, column: 2 });
	for (const o of [0, 4, 7, 11]) {
		const l = locate(text, o);
		assert.equal(offsetOf(text, l.line, l.column), o);
	}
	assert.equal(offsetOf(text, 9, 1), null);
	assert.deepEqual(linesOf(text, [11, 0, 7]), [4, 1, 3]);
});

test('error context shows the line around the error with a caret index', () => {
	const ctx = errorContext('{\n  "name": "x",,\n}', 15);
	assert.equal(ctx.line, '  "name": "x",,');
	assert.equal(ctx.line[ctx.caret], ',');
	const long = '[' + '1,'.repeat(100) + 'x]';
	const off = long.indexOf('x');
	const w = errorContext(long, off);
	assert.ok(w.line.length <= 62);
	assert.ok(w.line.startsWith('…'));
	assert.equal(w.line[w.caret], 'x');
	// Error at the very end of the input.
	const end = errorContext('{"a":', 5);
	assert.equal(end.caret, 5);
});

test('valid JSON parses, keeping number spelling and key order', () => {
	const r = parseJson('{"b":1,"2":2.50,"a":-0,"e":1E+5}');
	assert.equal(r.ok, true);
	if (!r.ok) return;
	assert.equal(r.value.t, 'obj');
	if (r.value.t !== 'obj') return;
	assert.deepEqual(r.value.entries.map((e) => e.key), ['b', '2', 'a', 'e']); // JSON.parse would put "2" first
	assert.deepEqual(r.value.entries.map((e) => (e.value.t === 'num' ? e.value.raw : '')), ['1', '2.50', '-0', '1E+5']);
});

test('strings decode every escape; raw text is kept', () => {
	const r = parseJson('"a\\"b\\\\c\\/d\\b\\f\\n\\r\\t\\u00e9\\ud83d\\ude00"');
	assert.equal(r.ok, true);
	if (r.ok && r.value.t === 'str') {
		assert.equal(r.value.value, JSON.parse('"a\\"b\\\\c\\/d\\b\\f\\n\\r\\t\\u00e9\\ud83d\\ude00"'));
		assert.equal(r.value.raw, '"a\\"b\\\\c\\/d\\b\\f\\n\\r\\t\\u00e9\\ud83d\\ude00"');
	}
});

test('warnings: integers beyond 2^53, long decimals, out-of-range numbers, duplicate keys, BOM, lone surrogates', () => {
	const r = parseJson(c(0xfeff) + '{"id":12345678901234567890,"ok":9007199254740991,"neg":-9007199254740993,"p":0.12345678901234567891,"big":1e400,"id":2,"s":"\\ud800"}');
	assert.equal(r.ok, true);
	if (!r.ok) return;
	const kinds = r.warnings.map((w) => `${w.kind}:${w.subject}`);
	assert.deepEqual(kinds, ['bom:', 'big-int:12345678901234567890', 'big-int:-9007199254740993', 'precision:0.12345678901234567891', 'range:1e400', 'duplicate-key:id', 'lone-surrogate:' + c(0xd800)]);
});

test('2^53 − 1 is safe; 2^53 + 1 is not', () => {
	const ok = parseJson('9007199254740991');
	assert.equal(ok.ok && ok.warnings.length, 0);
	const big = parseJson('9007199254740993');
	assert.equal(big.ok && big.warnings[0].kind, 'big-int');
	assert.equal(significantDigits('-0.000123e5'), 3);
	assert.equal(significantDigits('1.2300'), 5);
});

test('nesting deeper than the limit is rejected, at the limit is accepted', () => {
	const ok = '['.repeat(MAX_DEPTH + 1) + ']'.repeat(MAX_DEPTH + 1);
	assert.equal(parseJson(ok).ok, true);
	const deep = '['.repeat(MAX_DEPTH + 2) + ']'.repeat(MAX_DEPTH + 2);
	const r = parseJson(deep);
	assert.equal(r.ok, false);
	if (!r.ok) assert.match(r.error.message, /deeper than 512/);
});

test('empty and whitespace-only input', () => {
	for (const t of ['', '   \n\t']) {
		const r = parseJson(t);
		assert.equal(r.ok, false);
		if (!r.ok) assert.match(r.error.message, /empty/);
	}
});
