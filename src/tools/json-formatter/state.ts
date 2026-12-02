// Share-link state (TOOLS_ROADMAP.md §12.6). The JSON itself goes into the #hash only when it
// is 1,500 characters or fewer and the whole link still fits the 2,000-character limit;
// otherwise the link carries the options alone. Every value read back is re-validated.

import { encodeHashState, decodeHashState } from '../_shared/hash-state.ts';
import { INDENTS, type Indent } from './format.ts';
import { RUBY_KEYS, type RubyKeys } from './ruby.ts';
import { parseJson } from './parse.ts';

export const STATE_KEYS = ['indent', 'sort', 'keys', 'view', 'json'] as const;
export const VIEWS = ['text', 'tree', 'ruby'] as const;
export type View = (typeof VIEWS)[number];
export const MAX_SHARED_JSON = 1500;

export interface ShareOptions {
	indent: Indent;
	sort: boolean;
	keys: RubyKeys;
	view: View;
}

export function shareState(options: ShareOptions, json: string): { state: Record<string, string>; includesJson: boolean } {
	const base: Record<string, string> = {
		indent: options.indent,
		sort: options.sort ? '1' : '0',
		keys: options.keys,
		view: options.view,
	};
	if (json.length > 0 && json.length <= MAX_SHARED_JSON) {
		const withJson = { ...base, json };
		if (encodeHashState(withJson) !== null) return { state: withJson, includesJson: true };
	}
	return { state: base, includesJson: false };
}

export interface SharedState {
	options: Partial<ShareOptions>;
	json?: string;
	dropped: string[];
}

export function readShareHash(hash: string): SharedState | null {
	const raw = decodeHashState(hash, STATE_KEYS);
	if (!raw) return null;
	const out: SharedState = { options: {}, dropped: [] };
	const has = (k: string) => Object.prototype.hasOwnProperty.call(raw, k);
	if (has('indent')) {
		if ((INDENTS as readonly string[]).includes(raw.indent)) out.options.indent = raw.indent as Indent;
		else out.dropped.push('indent');
	}
	if (has('sort')) {
		if (raw.sort === '1' || raw.sort === '0') out.options.sort = raw.sort === '1';
		else out.dropped.push('sort');
	}
	if (has('keys')) {
		if ((RUBY_KEYS as readonly string[]).includes(raw.keys)) out.options.keys = raw.keys as RubyKeys;
		else out.dropped.push('keys');
	}
	if (has('view')) {
		if ((VIEWS as readonly string[]).includes(raw.view)) out.options.view = raw.view as View;
		else out.dropped.push('view');
	}
	if (has('json')) {
		if (raw.json.length <= MAX_SHARED_JSON && parseJson(raw.json).ok) out.json = raw.json;
		else out.dropped.push('json');
	}
	return out;
}
