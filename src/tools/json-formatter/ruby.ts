// JSON tree → Ruby literal. Pure.
//
// The output is what JSON.parse(text) (string keys) or JSON.parse(text, symbolize_names: true)
// (symbol keys) returns, written as Ruby source:
// - null → nil, true/false as is, numbers exactly as written. Ruby Integers have no size limit,
//   so 12345678901234567890 stays exact; decimals become Floats, as JSON.parse makes them.
// - A duplicated key keeps its first position and its last value, as a Ruby Hash built by
//   JSON.parse does.
// - Strings use double quotes with Ruby escapes, and "#{", "#$", "#@" are escaped so nothing
//   is interpolated.

import type { JsonNode } from './parse.ts';

export const RUBY_KEYS = ['symbol', 'string'] as const;
export type RubyKeys = (typeof RUBY_KEYS)[number];

/** Keys that can be written as `name:` without quotes. Anything else is quoted (`"my-key":`). */
const BARE_SYMBOL = /^[A-Za-z_][A-Za-z0-9_]*[?!]?$/;

const hex4 = (code: number) => code.toString(16).toUpperCase().padStart(4, '0');

const NAMED: Record<number, string> = {
	0x07: '\\a',
	0x08: '\\b',
	0x09: '\\t',
	0x0a: '\\n',
	0x0b: '\\v',
	0x0c: '\\f',
	0x0d: '\\r',
	0x1b: '\\e',
	0x22: '\\"',
	0x5c: '\\\\',
};

/** A Ruby double-quoted string literal for `s`. Lone surrogates become U+FFFD (Ruby rejects them). */
export function rubyString(s: string): string {
	let out = '"';
	for (let k = 0; k < s.length; k++) {
		const c = s.charCodeAt(k);
		const named = NAMED[c];
		if (named) {
			out += named;
		} else if (c === 0x23 && (s[k + 1] === '{' || s[k + 1] === '$' || s[k + 1] === '@')) {
			out += '\\#';
		} else if (c < 0x20 || c === 0x7f || c === 0x2028 || c === 0x2029) {
			out += '\\u' + hex4(c);
		} else if (c >= 0xd800 && c <= 0xdbff && s.charCodeAt(k + 1) >= 0xdc00 && s.charCodeAt(k + 1) <= 0xdfff) {
			out += s[k] + s[k + 1];
			k++;
		} else if (c >= 0xd800 && c <= 0xdfff) {
			out += '\\uFFFD';
		} else {
			out += s[k];
		}
	}
	return out + '"';
}

export function rubyKey(key: string, style: RubyKeys): string {
	if (style === 'string') return `${rubyString(key)} => `;
	return BARE_SYMBOL.test(key) ? `${key}: ` : `${rubyString(key)}: `;
}

/** Ruby source for the tree, indented with two spaces. */
export function toRuby(node: JsonNode, style: RubyKeys): string {
	const out: string[] = [];
	const write = (n: JsonNode, pad: string) => {
		switch (n.t) {
			case 'str':
				return void out.push(rubyString(n.value));
			case 'num':
				return void out.push(n.raw);
			case 'bool':
				return void out.push(n.value ? 'true' : 'false');
			case 'null':
				return void out.push('nil');
			case 'arr': {
				if (n.items.length === 0) return void out.push('[]');
				const inner = pad + '  ';
				out.push('[');
				n.items.forEach((item, k) => {
					out.push(k ? ',\n' : '\n', inner);
					write(item, inner);
				});
				return void out.push('\n', pad, ']');
			}
			case 'obj': {
				// First position, last value: what Hash#[]= does as JSON.parse reads the pairs.
				const order: string[] = [];
				const last = new Map<string, JsonNode>();
				for (const e of n.entries) {
					if (!last.has(e.key)) order.push(e.key);
					last.set(e.key, e.value);
				}
				if (order.length === 0) return void out.push('{}');
				const inner = pad + '  ';
				out.push('{');
				order.forEach((key, k) => {
					out.push(k ? ',\n' : '\n', inner, rubyKey(key, style));
					write(last.get(key) as JsonNode, inner);
				});
				return void out.push('\n', pad, '}');
			}
		}
	};
	write(node, '');
	return out.join('');
}
