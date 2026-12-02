// JSON parser for the formatter (RFC 8259). Pure; no DOM.
//
// Why not just JSON.parse? Three reasons:
// 1. Numbers are kept exactly as written. JSON.parse turns 12345678901234567890 into
//    12345678901234567000, and a formatter must never change data.
// 2. Object keys keep their written order (JSON.parse moves integer-like keys first)
//    and duplicates are kept and reported.
// 3. Errors carry a precise position and a plain-English explanation on every browser.
//
// The engine still has the last word on error positions: when this scanner rejects the
// text, `locateEngineError` reads the position out of JSON.parse's own message where the
// message contains one (see `positionFromEngineMessage`).

export type JsonNode =
	| { t: 'obj'; entries: JsonEntry[] }
	| { t: 'arr'; items: JsonNode[] }
	| { t: 'str'; value: string; raw: string }
	| { t: 'num'; raw: string }
	| { t: 'bool'; value: boolean }
	| { t: 'null' };

export interface JsonEntry {
	key: string;
	/** The key exactly as written, quotes included. */
	rawKey: string;
	value: JsonNode;
}

export type WarningKind = 'big-int' | 'precision' | 'range' | 'duplicate-key' | 'bom' | 'lone-surrogate';

export interface ParseWarning {
	kind: WarningKind;
	offset: number;
	/** The number or key concerned. */
	subject: string;
}

export interface ParseError {
	message: string;
	offset: number;
}

export type ParseResult = { ok: true; value: JsonNode; warnings: ParseWarning[]; depth: number; values: number } | { ok: false; error: ParseError };

/** Deeper nesting than this is rejected rather than risking a stack overflow. */
export const MAX_DEPTH = 512;

const MAX_SAFE = 9007199254740991n;

class Fail extends Error {
	offset: number;
	constructor(message: string, offset: number) {
		super(message);
		this.offset = offset;
	}
}

const describeChar = (ch: string | undefined): string => {
	if (ch === undefined) return 'the end of the input';
	const code = ch.charCodeAt(0);
	if (ch === '\n') return 'a line break';
	if (ch === '\r') return 'a carriage return';
	if (ch === '\t') return 'a tab';
	const hex = `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
	if (code < 0x20 || code === 0x7f) return `control character ${hex}`;
	if (code > 0x7f && /\s/.test(ch)) return `${hex}, a space character JSON does not allow (often pasted from a document or chat)`;
	if (code === 0x201c || code === 0x201d || code === 0x2018 || code === 0x2019) return `curly quote ${hex}; JSON needs straight double quotes`;
	return `'${ch}'`;
};

const WORD_HINTS: Record<string, string> = {
	True: "use lowercase 'true'",
	False: "use lowercase 'false'",
	None: "use 'null'",
	nil: "use 'null'",
	NULL: "use lowercase 'null'",
	Null: "use lowercase 'null'",
	undefined: "use 'null' or leave the property out",
	NaN: 'JSON has no NaN; use null or a string',
	Infinity: 'JSON has no Infinity; use null or a string',
};

const isWs = (c: number) => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;
const isDigit = (c: number) => c >= 0x30 && c <= 0x39;
const isHex = (c: number) => isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);

/**
 * Parse JSON text. A leading byte order mark is skipped with a warning (files saved by some
 * Windows editors start with one; JSON.parse rejects it). Offsets refer to the text as given.
 */
export function parseJson(text: string): ParseResult {
	const warnings: ParseWarning[] = [];
	let i = 0;
	let maxDepth = 0;
	let values = 0;
	const n = text.length;

	if (text.charCodeAt(0) === 0xfeff) {
		warnings.push({ kind: 'bom', offset: 0, subject: '' });
		i = 1;
	}

	const skipWs = () => {
		while (i < n && isWs(text.charCodeAt(i))) i++;
	};

	const unexpected = (context: string): never => {
		const ch = text[i];
		if (ch === undefined) throw new Fail(`The JSON ends too early: ${context}.`, i);
		if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) throw new Fail('Comments are not allowed in JSON.', i);
		if (ch === "'") throw new Fail('Strings and property names must use double quotes, not single quotes.', i);
		throw new Fail(`Unexpected ${describeChar(ch)}: ${context}.`, i);
	};

	const parseString = (): { value: string; raw: string } => {
		const start = i;
		i++; // opening quote
		let out = '';
		let chunk = i;
		for (;;) {
			if (i >= n) throw new Fail('This string is never closed: a closing double quote is missing.', i);
			const c = text.charCodeAt(i);
			if (c === 0x22) {
				out += text.slice(chunk, i);
				i++;
				return { value: out, raw: text.slice(start, i) };
			}
			if (c < 0x20) {
				throw new Fail(`Unescaped ${describeChar(text[i])} inside a string. Write it as an escape such as \\n or \\t.`, i);
			}
			if (c === 0x5c) {
				out += text.slice(chunk, i);
				i++;
				if (i >= n) throw new Fail('This string is never closed: a closing double quote is missing.', i);
				const e = text[i];
				switch (e) {
					case '"': out += '"'; break;
					case '\\': out += '\\'; break;
					case '/': out += '/'; break;
					case 'b': out += '\b'; break;
					case 'f': out += '\f'; break;
					case 'n': out += '\n'; break;
					case 'r': out += '\r'; break;
					case 't': out += '\t'; break;
					case 'u': {
						for (let k = 1; k <= 4; k++) {
							if (i + k >= n) throw new Fail('This string is never closed: a closing double quote is missing.', i + k);
							if (!isHex(text.charCodeAt(i + k))) throw new Fail(`Invalid \\u escape: expected four hex digits, found ${describeChar(text[i + k])}.`, i + k);
						}
						const code = parseInt(text.slice(i + 1, i + 5), 16);
						out += String.fromCharCode(code);
						i += 4;
						break;
					}
					default:
						throw new Fail(`Invalid escape \\${e}. JSON allows only \\" \\\\ \\/ \\b \\f \\n \\r \\t and \\uXXXX.`, i);
				}
				i++;
				chunk = i;
				continue;
			}
			i++;
		}
	};

	const checkSurrogates = (s: string, offset: number) => {
		for (let k = 0; k < s.length; k++) {
			const c = s.charCodeAt(k);
			if (c >= 0xd800 && c <= 0xdbff) {
				const d = s.charCodeAt(k + 1);
				if (d >= 0xdc00 && d <= 0xdfff) {
					k++;
					continue;
				}
			} else if (!(c >= 0xdc00 && c <= 0xdfff)) continue;
			warnings.push({ kind: 'lone-surrogate', offset, subject: s.length > 40 ? s.slice(0, 40) + '…' : s });
			return;
		}
	};

	const parseNumber = (): string => {
		const start = i;
		if (text[i] === '-') {
			i++;
			if (!isDigit(text.charCodeAt(i))) throw new Fail('A minus sign must be followed by a digit.', i);
		}
		if (text[i] === '0') {
			i++;
			if (isDigit(text.charCodeAt(i))) throw new Fail('Numbers cannot have leading zeros. Quote it if it is an identifier such as a ZIP code.', i);
		} else {
			while (isDigit(text.charCodeAt(i))) i++;
		}
		let isInt = true;
		if (text[i] === '.') {
			isInt = false;
			i++;
			if (!isDigit(text.charCodeAt(i))) throw new Fail('A decimal point must be followed by at least one digit.', i);
			while (isDigit(text.charCodeAt(i))) i++;
		}
		if (text[i] === 'e' || text[i] === 'E') {
			isInt = false;
			i++;
			if (text[i] === '+' || text[i] === '-') i++;
			if (!isDigit(text.charCodeAt(i))) throw new Fail('An exponent (e or E) must be followed by digits.', i);
			while (isDigit(text.charCodeAt(i))) i++;
		}
		const raw = text.slice(start, i);
		if (isInt) {
			const digits = raw.replace('-', '');
			if (digits.length >= 16 && BigInt(digits) > MAX_SAFE) warnings.push({ kind: 'big-int', offset: start, subject: raw });
		} else if (!Number.isFinite(Number(raw))) {
			warnings.push({ kind: 'range', offset: start, subject: raw });
		} else if (significantDigits(raw) > 17) {
			warnings.push({ kind: 'precision', offset: start, subject: raw });
		}
		return raw;
	};

	const parseLiteral = (word: 'true' | 'false' | 'null'): void => {
		for (let k = 0; k < word.length; k++) {
			if (text[i + k] !== word[k]) {
				i += k;
				if (i >= n) unexpected(`expected '${word}'`);
				throw new Fail(`Unexpected ${describeChar(text[i])}: expected '${word}'.`, i);
			}
		}
		i += word.length;
	};

	const parseValue = (depth: number, context: string): JsonNode => {
		if (depth > maxDepth) maxDepth = depth;
		if (depth > MAX_DEPTH) throw new Fail(`Nesting is deeper than ${MAX_DEPTH} levels, which this tool does not format.`, i);
		values++;
		const ch = text[i];
		if (ch === '{') return parseObject(depth);
		if (ch === '[') return parseArray(depth);
		if (ch === '"') {
			const s = parseString();
			checkSurrogates(s.value, i - s.raw.length);
			return { t: 'str', value: s.value, raw: s.raw };
		}
		if (ch === '-' || isDigit(text.charCodeAt(i))) return { t: 'num', raw: parseNumber() };
		const word = /^[A-Za-z_]\w*/.exec(text.slice(i, i + 20))?.[0];
		if (word && WORD_HINTS[word]) throw new Fail(`'${word}' is not a JSON value: ${WORD_HINTS[word]}.`, i);
		if (ch === 't') {
			parseLiteral('true');
			return { t: 'bool', value: true };
		}
		if (ch === 'f') {
			parseLiteral('false');
			return { t: 'bool', value: false };
		}
		if (ch === 'n') {
			parseLiteral('null');
			return { t: 'null' };
		}
		if (word) throw new Fail(`'${word}' is not a JSON value. Strings need double quotes.`, i);
		return unexpected(context);
	};

	const parseObject = (depth: number): JsonNode => {
		i++; // {
		const entries: JsonEntry[] = [];
		const seen = new Set<string>();
		skipWs();
		if (text[i] === '}') {
			i++;
			return { t: 'obj', entries };
		}
		for (;;) {
			if (text[i] !== '"') {
				if (text[i] === '}' && entries.length) throw new Fail("Expected a property name after ','. JSON does not allow a trailing comma.", i);
				if (text[i] !== undefined && /[A-Za-z_$]/.test(text[i])) throw new Fail('Property names must be in double quotes.', i);
				unexpected(entries.length ? "expected a property name after ','" : "expected a property name or '}'");
			}
			const keyStart = i;
			const k = parseString();
			checkSurrogates(k.value, keyStart);
			if (seen.has(k.value)) warnings.push({ kind: 'duplicate-key', offset: keyStart, subject: k.value });
			else seen.add(k.value);
			skipWs();
			if (text[i] !== ':') unexpected("expected ':' after the property name");
			i++;
			skipWs();
			const value = parseValue(depth + 1, 'expected a value after the colon');
			entries.push({ key: k.value, rawKey: k.raw, value });
			skipWs();
			if (text[i] === ',') {
				i++;
				skipWs();
				continue;
			}
			if (text[i] === '}') {
				i++;
				return { t: 'obj', entries };
			}
			unexpected("expected ',' or '}' after the property value");
		}
	};

	const parseArray = (depth: number): JsonNode => {
		i++; // [
		const items: JsonNode[] = [];
		skipWs();
		if (text[i] === ']') {
			i++;
			return { t: 'arr', items };
		}
		for (;;) {
			if (text[i] === ']' && items.length) throw new Fail("Expected a value after ','. JSON does not allow a trailing comma.", i);
			items.push(parseValue(depth + 1, items.length ? "expected a value after ','" : "expected a value or ']'"));
			skipWs();
			if (text[i] === ',') {
				i++;
				skipWs();
				continue;
			}
			if (text[i] === ']') {
				i++;
				return { t: 'arr', items };
			}
			unexpected("expected ',' or ']' after the array element");
		}
	};

	try {
		skipWs();
		if (i >= n) return { ok: false, error: { message: 'The input is empty.', offset: i } };
		const value = parseValue(0, 'expected a JSON value');
		skipWs();
		if (i < n) throw new Fail(`Unexpected ${describeChar(text[i])} after the end of the JSON value. Only one top-level value is allowed (JSON Lines need one parse per line).`, i);
		return { ok: true, value, warnings, depth: maxDepth, values };
	} catch (err) {
		if (err instanceof Fail) return { ok: false, error: { message: err.message, offset: err.offset } };
		throw err;
	}
}

/** Significant digits in a decimal literal's mantissa (1.2300e5 → 5). */
export function significantDigits(raw: string): number {
	const mantissa = raw.replace(/^-/, '').replace(/[eE].*$/, '').replace('.', '');
	return mantissa.replace(/^0+/, '').length;
}

// --- Positions --------------------------------------------------------------------------

export interface Location {
	offset: number;
	/** 1-based. Line breaks are \n, \r\n and a lone \r, as V8 counts them. */
	line: number;
	/** 1-based, in UTF-16 code units (what JSON.parse reports). */
	column: number;
}

export function locate(text: string, offset: number): Location {
	const at = Math.max(0, Math.min(offset, text.length));
	let line = 1;
	let lineStart = 0;
	for (let k = 0; k < at; k++) {
		const c = text.charCodeAt(k);
		if (c === 0x0a || (c === 0x0d && text.charCodeAt(k + 1) !== 0x0a)) {
			line++;
			lineStart = k + 1;
		}
	}
	return { offset: at, line, column: at - lineStart + 1 };
}

/** Line numbers for many offsets in one pass over the text. */
export function linesOf(text: string, offsets: number[]): number[] {
	const order = offsets.map((o, k) => k).sort((a, b) => offsets[a] - offsets[b]);
	const lines = new Array<number>(offsets.length);
	let line = 1;
	let k = 0;
	for (const idx of order) {
		const target = Math.min(offsets[idx], text.length);
		for (; k < target; k++) {
			const c = text.charCodeAt(k);
			if (c === 0x0a || (c === 0x0d && text.charCodeAt(k + 1) !== 0x0a)) line++;
		}
		lines[idx] = line;
	}
	return lines;
}

/** Offset of a 1-based line and column, or null if out of range. */
export function offsetOf(text: string, line: number, column: number): number | null {
	let current = 1;
	let start = 0;
	for (let k = 0; k < text.length && current < line; k++) {
		const c = text.charCodeAt(k);
		if (c === 0x0a || (c === 0x0d && text.charCodeAt(k + 1) !== 0x0a)) {
			current++;
			start = k + 1;
		}
	}
	if (current !== line) return null;
	const offset = start + column - 1;
	return offset >= 0 && offset <= text.length ? offset : null;
}

/**
 * Read an error position out of a JSON.parse message. Formats seen:
 *   V8 (Chrome 120+, Node 20+): "Expected ',' or '}' after property value in JSON at position 6 (line 1 column 7)"
 *   V8 without a position:      "Unexpected token 'N', "[NaN]" is not valid JSON"  → null (use the scanner)
 *   V8 / Safari at the end:     "Unexpected end of JSON input", "JSON Parse error: Unexpected EOF" → end of text
 *   older V8:                   "Unexpected token } in JSON at position 7"
 *   Firefox:                    "JSON.parse: expected ',' … at line 1 column 8 of the JSON data"
 */
export function positionFromEngineMessage(message: string, text: string): number | null {
	const pos = /\bat position (\d+)/.exec(message);
	if (pos) {
		const offset = Number(pos[1]);
		return offset <= text.length ? offset : null;
	}
	const lc = /\bline (\d+) column (\d+)/.exec(message);
	if (lc) return offsetOf(text, Number(lc[1]), Number(lc[2]));
	if (/unexpected end of (JSON input|data)|unexpected EOF/i.test(message)) return text.length;
	return null;
}

/** The engine's position for an error in `text`, or null when JSON.parse accepts it or gives none. */
export function engineErrorOffset(text: string): number | null {
	try {
		JSON.parse(text);
		return null;
	} catch (err) {
		return positionFromEngineMessage(String((err as Error)?.message ?? ''), text);
	}
}

export interface ErrorContext {
	/** The line holding the error, trimmed to a window around it. */
	line: string;
	/** Index of the offending character within `line`. */
	caret: number;
}

/** The text around an error, at most `width` characters, with tabs shown as one space. */
export function errorContext(text: string, offset: number, width = 60): ErrorContext {
	let start = offset;
	while (start > 0 && text[start - 1] !== '\n' && text[start - 1] !== '\r') start--;
	let end = offset;
	while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end++;
	let from = start;
	let to = end;
	if (to - from > width) {
		from = Math.max(start, offset - Math.floor(width * 0.6));
		to = Math.min(end, from + width);
		from = Math.max(start, Math.min(from, to - width));
	}
	let line = text.slice(from, to).replace(/[\t]/g, ' ');
	let caret = offset - from;
	if (from > start) {
		line = '…' + line;
		caret += 1;
	}
	if (to < end) line += '…';
	return { line, caret };
}
