// JWT decoding (RFC 7519, JWS Compact Serialization from RFC 7515 §7.1). Pure; no DOM.
// A token is three base64url segments: header.payload.signature. Decoding needs no key;
// anyone holding a token can read it, which is why the payload must never hold secrets.

export type JsonObject = Record<string, unknown>;

export type Decoded = {
	ok: true;
	header: JsonObject;
	payload: JsonObject;
	/** header.payload exactly as in the token: the bytes the signature covers. */
	signingInput: string;
	signature: Uint8Array;
	alg: string | null;
	warnings: string[];
};

export type DecodeResult = Decoded | { ok: false; message: string; empty?: boolean };

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const VALUE = new Map<string, number>([...B64URL].map((ch, k) => [ch, k]));

export type Base64Result = { ok: true; bytes: Uint8Array; padded: boolean } | { ok: false; message: string };

/**
 * Strict base64url decoding (RFC 4648 §5). Rejects '+' and '/' (standard Base64), other
 * characters, and impossible lengths. Trailing '=' padding is accepted but reported, since
 * RFC 7515 §2 says JWS omits it.
 */
export function decodeBase64Url(segment: string, name: string): Base64Result {
	let body = segment;
	let padded = false;
	const pad = /=+$/.exec(body);
	if (pad) {
		padded = true;
		body = body.slice(0, pad.index);
		if (pad[0].length > 2 || (body.length + pad[0].length) % 4 !== 0) return { ok: false, message: `The ${name} has the wrong amount of '=' padding.` };
	}
	for (let k = 0; k < body.length; k++) {
		const ch = body[k];
		if (VALUE.has(ch)) continue;
		if (ch === '+' || ch === '/') return { ok: false, message: `The ${name} contains '${ch}' at character ${k + 1}. That is standard Base64; JWTs use base64url, which writes '-' and '_' instead.` };
		if (ch === '=') return { ok: false, message: `The ${name} has '=' in the middle (character ${k + 1}). Padding may only appear at the end.` };
		const shown = /[\x21-\x7e]/.test(ch) ? `'${ch}'` : `U+${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
		return { ok: false, message: `The ${name} contains ${shown} at character ${k + 1}, which is not a base64url character.` };
	}
	if (body.length % 4 === 1) return { ok: false, message: `The ${name} is ${body.length} characters long, which no base64url value can be. Part of it is probably missing; check that the whole token was copied.` };
	const bytes = new Uint8Array(Math.floor((body.length * 3) / 4));
	let acc = 0;
	let bits = 0;
	let out = 0;
	for (let k = 0; k < body.length; k++) {
		acc = (acc << 6) | (VALUE.get(body[k]) as number);
		bits += 6;
		if (bits >= 8) {
			bits -= 8;
			bytes[out++] = (acc >> bits) & 0xff;
		}
	}
	return { ok: true, bytes, padded };
}

export function encodeBase64Url(bytes: Uint8Array): string {
	let out = '';
	let k = 0;
	for (; k + 2 < bytes.length; k += 3) {
		const n = (bytes[k] << 16) | (bytes[k + 1] << 8) | bytes[k + 2];
		out += B64URL[n >> 18] + B64URL[(n >> 12) & 63] + B64URL[(n >> 6) & 63] + B64URL[n & 63];
	}
	const rest = bytes.length - k;
	if (rest === 1) {
		const n = bytes[k] << 16;
		out += B64URL[n >> 18] + B64URL[(n >> 12) & 63];
	} else if (rest === 2) {
		const n = (bytes[k] << 16) | (bytes[k + 1] << 8);
		out += B64URL[n >> 18] + B64URL[(n >> 12) & 63] + B64URL[(n >> 6) & 63];
	}
	return out;
}

type SegmentResult = { ok: true; value: JsonObject; padded: boolean } | { ok: false; message: string };

function decodeJsonSegment(segment: string, name: 'header' | 'payload'): SegmentResult {
	if (segment === '') return { ok: false, message: `The ${name} segment is empty.` };
	const b = decodeBase64Url(segment, name);
	if (!b.ok) return b;
	let text: string;
	try {
		text = new TextDecoder('utf-8', { fatal: true }).decode(b.bytes);
	} catch {
		return { ok: false, message: `The ${name} decodes to bytes that are not valid UTF-8 text, so it is not JSON.` };
	}
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch (err) {
		const preview = text.length > 60 ? text.slice(0, 60) + '…' : text;
		return { ok: false, message: `The ${name} decodes to text that is not valid JSON (${String((err as Error).message).replace(/, ".*" is not valid JSON$/s, '')}). It starts: ${JSON.stringify(preview)}` };
	}
	if (value === null || typeof value !== 'object' || Array.isArray(value)) {
		return { ok: false, message: `The ${name} must be a JSON object, but it decodes to ${Array.isArray(value) ? 'an array' : value === null ? 'null' : `a ${typeof value}`}.` };
	}
	return { ok: true, value: value as JsonObject, padded: b.padded };
}

/** Decode a token as pasted. Accepts a leading "Bearer " and strips whitespace (with a note). */
export function decodeJwt(raw: string): DecodeResult {
	const warnings: string[] = [];
	let token = raw.trim();
	if (token === '') return { ok: false, message: 'Paste a token to decode it.', empty: true };
	const bearer = /^(?:authorization:\s*)?bearer\s+/i.exec(token);
	if (bearer) {
		token = token.slice(bearer[0].length);
		warnings.push('Removed the "Bearer" prefix; the token is the part after it.');
	}
	if (/\s/.test(token)) {
		token = token.replace(/\s+/g, '');
		warnings.push('Removed spaces or line breaks from inside the token. A JWT never contains whitespace, so check it was not wrapped or truncated.');
	}
	const parts = token.split('.');
	if (parts.length === 5) {
		return { ok: false, message: 'This token has five parts, so it is an encrypted JWT (JWE). Its payload cannot be read without the decryption key, and this tool only decodes signed tokens (JWS).' };
	}
	if (parts.length !== 3) {
		return {
			ok: false,
			message: `A JWT has three parts separated by dots (header.payload.signature); this has ${parts.length === 1 ? 'no dots' : `${parts.length} parts`}. ${parts.length === 2 ? 'If it ends with the payload, the trailing dot of an unsigned token may be missing.' : 'Check that the whole token was copied.'}`,
		};
	}
	const header = decodeJsonSegment(parts[0], 'header');
	if (!header.ok) return header;
	const payload = decodeJsonSegment(parts[1], 'payload');
	if (!payload.ok) return payload;
	let signature = new Uint8Array(0);
	if (parts[2] !== '') {
		const sig = decodeBase64Url(parts[2], 'signature');
		if (!sig.ok) return sig;
		signature = sig.bytes;
		if (sig.padded) warnings.push("The signature ends with '=' padding, which RFC 7515 leaves out. Most libraries accept it, some do not.");
	}
	if (header.padded || payload.padded) warnings.push("The header or payload ends with '=' padding, which RFC 7515 leaves out. Most libraries accept it, but the signature covers the padded text.");

	const algValue = header.value.alg;
	const alg = typeof algValue === 'string' ? algValue : null;
	if (algValue === undefined) warnings.push('The header has no "alg". RFC 7515 requires it, and libraries reject tokens without it.');
	else if (alg === null) warnings.push('The header\'s "alg" is not a string, which no library accepts.');

	return { ok: true, header: header.value, payload: payload.value, signingInput: `${parts[0]}.${parts[1]}`, signature, alg, warnings };
}
