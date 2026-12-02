// One pass over the input: parse, report, format, and (optionally) write Ruby. Pure, so the
// same function runs in the Web Worker (inputs over 1 MB) and inline (smaller inputs, or no
// Worker support). TOOLS_ROADMAP.md §7 #24, §10.3.

import { parseJson, locate, linesOf, errorContext, engineErrorOffset, type JsonNode, type ParseWarning } from './parse.ts';
import { formatJson, sortKeys, indentUnit, countNodes, type Indent, type Counts } from './format.ts';
import { toRuby, type RubyKeys } from './ruby.ts';

/** Hard cap, checked in the widget (before reading a file) and again here. */
export const MAX_BYTES = 5_000_000;
/** Inputs larger than this are processed in a Web Worker. */
export const WORKER_BYTES = 1_000_000;
/** Warnings listed individually; the rest are counted. */
export const MAX_LISTED_WARNINGS = 20;

export interface JsonOptions {
	indent: Indent;
	sortKeys: boolean;
	/** null → skip the Ruby output. */
	rubyKeys: RubyKeys | null;
}

export interface JsonError {
	message: string;
	line: number;
	column: number;
	offset: number;
	context: { line: string; caret: number };
	/** Where the position came from: JSON.parse's own message, or this tool's scanner. */
	source: 'engine' | 'scanner';
}

export type JsonOutcome =
	| {
			ok: true;
			tree: JsonNode;
			output: string;
			ruby: string | null;
			warnings: string[];
			counts: Counts;
			depth: number;
			inputBytes: number;
			outputBytes: number;
	  }
	| { ok: false; error: JsonError };

export const utf8Bytes = (s: string): number => {
	// Faster than TextEncoder for multi-megabyte strings and needs no allocation.
	let bytes = 0;
	for (let k = 0; k < s.length; k++) {
		const c = s.charCodeAt(k);
		if (c < 0x80) bytes += 1;
		else if (c < 0x800) bytes += 2;
		else if (c >= 0xd800 && c <= 0xdbff && k + 1 < s.length) {
			bytes += 4;
			k++;
		} else bytes += 3;
	}
	return bytes;
};

export function describeWarning(w: ParseWarning, line: number): string {
	switch (w.kind) {
		case 'big-int':
			return `Line ${line}: ${w.subject} is larger than 2^53 (9007199254740991). It is kept exactly here and Ruby's JSON.parse reads it exactly, but JavaScript's JSON.parse would round it to ${String(Number(w.subject))}.`;
		case 'precision':
			return `Line ${line}: ${w.subject} has more than 17 significant digits. It is kept as written, but a JavaScript number or a Ruby Float rounds it (use decimal_class: BigDecimal in Ruby to keep it).`;
		case 'range':
			return `Line ${line}: ${w.subject} is outside the range of a 64-bit float, so JavaScript and Ruby both read it as Infinity.`;
		case 'duplicate-key':
			return `Line ${line}: the key "${w.subject}" appears more than once in the same object. JSON.parse in JavaScript and Ruby keeps the last value; the Ruby output does the same.`;
		case 'bom':
			return 'The input starts with a byte order mark (BOM). It was skipped; JavaScript\'s JSON.parse rejects it.';
		case 'lone-surrogate':
			return `Line ${line}: a string contains an unpaired \\u surrogate escape. JSON.parse accepts it, but it is not valid Unicode; the Ruby output replaces it with U+FFFD.`;
	}
}

export function processJson(text: string, options: JsonOptions): JsonOutcome {
	const inputBytes = utf8Bytes(text);
	if (inputBytes > MAX_BYTES) {
		return {
			ok: false,
			error: { message: `The input is ${inputBytes.toLocaleString('en-US')} bytes; the limit is 5,000,000 bytes (5 MB).`, line: 1, column: 1, offset: 0, context: { line: '', caret: 0 }, source: 'scanner' },
		};
	}
	const parsed = parseJson(text);
	if (!parsed.ok) {
		const engine = engineErrorOffset(text);
		const offset = engine ?? parsed.error.offset;
		const loc = locate(text, offset);
		return {
			ok: false,
			error: { message: parsed.error.message, line: loc.line, column: loc.column, offset, context: errorContext(text, offset), source: engine === null ? 'scanner' : 'engine' },
		};
	}
	const tree = options.sortKeys ? sortKeys(parsed.value) : parsed.value;
	const output = formatJson(tree, indentUnit(options.indent));
	const ruby = options.rubyKeys ? toRuby(tree, options.rubyKeys) : null;

	const listed = parsed.warnings.slice(0, MAX_LISTED_WARNINGS);
	const lines = linesOf(text, listed.map((w) => w.offset));
	const warnings = listed.map((w, k) => describeWarning(w, lines[k]));
	const rest = parsed.warnings.length - listed.length;
	if (rest > 0) warnings.push(`…and ${rest} more like these.`);

	return {
		ok: true,
		tree,
		output,
		ruby,
		warnings,
		counts: countNodes(tree),
		depth: parsed.depth,
		inputBytes,
		outputBytes: utf8Bytes(output),
	};
}
