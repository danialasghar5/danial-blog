// Formatting, minifying and key sorting for the parsed tree (parse.ts). Pure.
// Strings, keys and numbers are written back exactly as they appeared in the input
// (escapes and number spelling included); only whitespace and, optionally, key order change.

import type { JsonNode, JsonEntry } from './parse.ts';

export const INDENTS = ['2', '4', 'tab', 'min'] as const;
export type Indent = (typeof INDENTS)[number];

export const indentUnit = (indent: Indent): string | null =>
	indent === 'min' ? null : indent === 'tab' ? '\t' : ' '.repeat(Number(indent));

/** Format a tree. `indent` null → minified (no whitespace at all). */
export function formatJson(node: JsonNode, indent: string | null): string {
	const out: string[] = [];
	const write = (n: JsonNode, pad: string) => {
		switch (n.t) {
			case 'str':
				out.push(n.raw);
				return;
			case 'num':
				out.push(n.raw);
				return;
			case 'bool':
				out.push(n.value ? 'true' : 'false');
				return;
			case 'null':
				out.push('null');
				return;
			case 'arr': {
				if (n.items.length === 0) return void out.push('[]');
				if (indent === null) {
					out.push('[');
					n.items.forEach((item, k) => {
						if (k) out.push(',');
						write(item, pad);
					});
					return void out.push(']');
				}
				const inner = pad + indent;
				out.push('[');
				n.items.forEach((item, k) => {
					out.push(k ? ',\n' : '\n', inner);
					write(item, inner);
				});
				return void out.push('\n', pad, ']');
			}
			case 'obj': {
				if (n.entries.length === 0) return void out.push('{}');
				if (indent === null) {
					out.push('{');
					n.entries.forEach((e, k) => {
						if (k) out.push(',');
						out.push(e.rawKey, ':');
						write(e.value, pad);
					});
					return void out.push('}');
				}
				const inner = pad + indent;
				out.push('{');
				n.entries.forEach((e, k) => {
					out.push(k ? ',\n' : '\n', inner, e.rawKey, ': ');
					write(e.value, inner);
				});
				return void out.push('\n', pad, '}');
			}
		}
	};
	write(node, '');
	return out.join('');
}

/**
 * Compare two strings by Unicode code point. This is the order Ruby's String#<=> gives for
 * UTF-8 strings (byte order), and it differs from JavaScript's default sort only when
 * characters outside the Basic Multilingual Plane (emoji, for example) are involved.
 */
export function compareCodePoints(a: string, b: string): number {
	const len = Math.min(a.length, b.length);
	for (let k = 0; k < len; k++) {
		const x = a.charCodeAt(k);
		const y = b.charCodeAt(k);
		if (x === y) continue;
		// A surrogate (0xD800–0xDFFF) stands for a code point above 0xFFFF, so it sorts after
		// every BMP character, including 0xE000–0xFFFF.
		const xs = x >= 0xd800 && x <= 0xdfff;
		const ys = y >= 0xd800 && y <= 0xdfff;
		if (xs !== ys) return xs ? 1 : -1;
		return x - y;
	}
	return a.length - b.length;
}

/** Sort object keys at every level. Stable: duplicate keys keep their written order. */
export function sortKeys(node: JsonNode): JsonNode {
	if (node.t === 'arr') return { t: 'arr', items: node.items.map(sortKeys) };
	if (node.t !== 'obj') return node;
	const entries: JsonEntry[] = node.entries.map((e) => ({ key: e.key, rawKey: e.rawKey, value: sortKeys(e.value) }));
	entries.sort((a, b) => compareCodePoints(a.key, b.key));
	return { t: 'obj', entries };
}

export interface Counts {
	objects: number;
	arrays: number;
	keys: number;
	leaves: number;
}

export function countNodes(node: JsonNode): Counts {
	const c: Counts = { objects: 0, arrays: 0, keys: 0, leaves: 0 };
	const walk = (n: JsonNode) => {
		if (n.t === 'obj') {
			c.objects++;
			c.keys += n.entries.length;
			for (const e of n.entries) walk(e.value);
		} else if (n.t === 'arr') {
			c.arrays++;
			for (const item of n.items) walk(item);
		} else c.leaves++;
	};
	walk(node);
	return c;
}
