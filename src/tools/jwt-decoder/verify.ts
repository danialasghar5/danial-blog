// HMAC signature verification (HS256/384/512, RFC 7518 §3.2) with WebCrypto, plus the
// algorithm and secret checks. The SubtleCrypto object is passed in, so tests run under Node
// with the same API the browser uses. Secrets are only ever held in memory for one call.

import { decodeBase64Url } from './decode.ts';

export const HMAC_ALGS = { HS256: 'SHA-256', HS384: 'SHA-384', HS512: 'SHA-512' } as const;
export type HmacAlg = keyof typeof HMAC_ALGS;
/** Output size of each hash, which RFC 7518 §3.2 sets as the minimum key size. */
export const HASH_BYTES: Record<HmacAlg, number> = { HS256: 32, HS384: 48, HS512: 64 };

export const SECRET_ENCODINGS = ['text', 'base64'] as const;
export type SecretEncoding = (typeof SECRET_ENCODINGS)[number];

export const isHmacAlg = (alg: string | null): alg is HmacAlg => alg !== null && Object.prototype.hasOwnProperty.call(HMAC_ALGS, alg);

export type SecretResult = { ok: true; bytes: Uint8Array } | { ok: false; message: string };

/**
 * The secret's bytes. Text is UTF-8 encoded as typed (Devise-JWT, the jwt gem and most
 * libraries take the secret string as is). Base64 accepts the standard and URL-safe alphabets,
 * with or without padding, for keys stored encoded, such as the RFC 7515 example key.
 */
export function parseSecret(secret: string, encoding: SecretEncoding): SecretResult {
	if (encoding === 'text') return { ok: true, bytes: new TextEncoder().encode(secret) };
	const compact = secret.replace(/\s+/g, '').replace(/\+/g, '-').replace(/\//g, '_');
	const r = decodeBase64Url(compact, 'secret');
	if (!r.ok) return { ok: false, message: r.message.replace(/ JWTs use base64url.*$/, '') };
	return { ok: true, bytes: r.bytes };
}

/** Warnings about the algorithm, and about the secret when one was entered. */
export function algorithmWarnings(alg: string | null, signatureBytes: number, secret: string, secretBytes: number): string[] {
	const out: string[] = [];
	const entered = secret.length > 0;
	if (alg !== null && alg.toLowerCase() === 'none') {
		out.push('alg is "none": this token is unsigned, so anyone can change its claims. Never accept it. The Ruby jwt gem rejects it when you verify with an algorithm such as HS256; make sure every verifier pins the algorithm.');
		if (alg !== 'none') out.push(`alg is "${alg}", a capitalisation of "none" used to slip past checks that compare it case-sensitively.`);
		if (signatureBytes > 0) out.push('The token says alg "none" but still carries a signature segment, which RFC 7515 does not allow for an unsecured token.');
		if (entered) out.push('A secret was entered, but an unsigned token has nothing to check it against.');
		return out;
	}
	if (alg !== null && !isHmacAlg(alg)) {
		if (entered) out.push(`This token uses ${alg}, which is not an HMAC algorithm. A shared secret cannot verify it; only HS256, HS384 and HS512 can be checked here.`);
		return out;
	}
	if (!isHmacAlg(alg) || !entered) return out;
	if (/-----BEGIN [A-Z ]*(PUBLIC KEY|CERTIFICATE|PRIVATE KEY)-----/.test(secret)) {
		out.push(`The secret looks like a PEM key, but ${alg} uses a shared secret. Verifying an HMAC token with an RSA public key as the secret is the classic algorithm-confusion attack: if your server does this, anyone with the public key can forge tokens. Pin the algorithm when you verify.`);
	}
	if (secretBytes < HASH_BYTES[alg]) {
		out.push(`The secret is ${secretBytes * 8} bits. RFC 7518 §3.2 requires at least ${HASH_BYTES[alg] * 8} bits for ${alg}, and a short secret can be brute-forced offline from any token you issue.`);
	}
	if (signatureBytes !== HASH_BYTES[alg]) {
		out.push(`The signature is ${signatureBytes} bytes, but ${alg} produces ${HASH_BYTES[alg]}. It cannot be a valid ${alg} signature; the token may have been cut off or re-labelled.`);
	}
	return out;
}

export type VerifyOutcome = 'valid' | 'invalid' | 'no-secret' | 'unsupported' | 'unsigned' | 'error';

/** Check an HMAC signature. Never throws: a WebCrypto failure returns 'error'. */
export async function verifyHmac(subtle: SubtleCrypto, alg: string | null, signingInput: string, signature: Uint8Array, secretBytes: Uint8Array | null): Promise<VerifyOutcome> {
	if (alg !== null && alg.toLowerCase() === 'none') return 'unsigned';
	if (!isHmacAlg(alg)) return 'unsupported';
	if (!secretBytes || secretBytes.length === 0) return 'no-secret'; // WebCrypto rejects an empty HMAC key
	try {
		const key = await subtle.importKey('raw', secretBytes, { name: 'HMAC', hash: HMAC_ALGS[alg] }, false, ['verify']);
		return (await subtle.verify('HMAC', key, signature, new TextEncoder().encode(signingInput))) ? 'valid' : 'invalid';
	} catch {
		return 'error';
	}
}
