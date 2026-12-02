import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { decodeJwt, decodeBase64Url, encodeBase64Url } from './decode.ts';
import { claimRows, checkTimes, formatSpan } from './claims.ts';
import { verifyHmac, parseSecret, algorithmWarnings } from './verify.ts';
import { RFC7515_TOKEN, RFC7515_KEY, UNSECURED_EXAMPLE } from './examples.ts';

const subtle = globalThis.crypto.subtle;

// RFC 7519 §3.1 and RFC 7515 Appendix A.1 use the same token (fetched from rfc-editor.org,
// line breaks removed). Header octets include a CRLF and a leading space, exactly as printed.
const RFC_HEADER_B64 = 'eyJ0eXAiOiJKV1QiLA0KICJhbGciOiJIUzI1NiJ9';
const RFC_PAYLOAD_B64 = 'eyJpc3MiOiJqb2UiLA0KICJleHAiOjEzMDA4MTkzODAsDQogImh0dHA6Ly9leGFtcGxlLmNvbS9pc19yb290Ijp0cnVlfQ';
const RFC_SIGNATURE_B64 = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const RFC_KEY_K = 'AyM1SysPpbyDfgZld3umj1qzKObwVMkoqQ-EstJQLr_T-1qS0gZH75aKtMN3Yj0iPS4hcgUuTwjAzZr1Z9CAow';
const RFC_SIGNATURE_OCTETS = [116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186, 22, 212, 37, 77, 105, 214, 191, 240, 91, 88, 5, 88, 83, 132, 141, 121];
const RFC_HEADER_OCTETS = [123, 34, 116, 121, 112, 34, 58, 34, 74, 87, 84, 34, 44, 13, 10, 32, 34, 97, 108, 103, 34, 58, 34, 72, 83, 50, 53, 54, 34, 125];

const sign = (alg: 'sha256' | 'sha384' | 'sha512', input: string, key: Uint8Array | string) => encodeBase64Url(new Uint8Array(createHmac(alg, key).update(input).digest()));
const b64json = (v: unknown) => encodeBase64Url(new TextEncoder().encode(JSON.stringify(v)));

test('the examples module holds the RFC values exactly', () => {
	assert.equal(RFC7515_TOKEN, `${RFC_HEADER_B64}.${RFC_PAYLOAD_B64}.${RFC_SIGNATURE_B64}`);
	assert.equal(RFC7515_KEY, RFC_KEY_K);
});

test('RFC 7519 §3.1: decodes the example header and claims', () => {
	const r = decodeJwt(RFC7515_TOKEN);
	assert.equal(r.ok, true);
	if (!r.ok) return;
	assert.deepEqual(r.header, { typ: 'JWT', alg: 'HS256' });
	assert.deepEqual(r.payload, { iss: 'joe', exp: 1300819380, 'http://example.com/is_root': true });
	assert.equal(r.alg, 'HS256');
	assert.equal(r.signingInput, `${RFC_HEADER_B64}.${RFC_PAYLOAD_B64}`);
	assert.deepEqual(Array.from(r.signature), RFC_SIGNATURE_OCTETS);
	assert.deepEqual(r.warnings, []);
	const header = decodeBase64Url(RFC_HEADER_B64, 'header');
	assert.ok(header.ok && Array.from(header.bytes).join() === RFC_HEADER_OCTETS.join());
});

test('RFC 7515 A.1: the HS256 signature verifies with the example key, and fails with any other', async () => {
	const r = decodeJwt(RFC7515_TOKEN);
	assert.ok(r.ok);
	if (!r.ok) return;
	const key = parseSecret(RFC_KEY_K, 'base64');
	assert.ok(key.ok);
	if (!key.ok) return;
	assert.equal(key.bytes.length, 64);
	assert.equal(await verifyHmac(subtle, r.alg, r.signingInput, r.signature, key.bytes), 'valid');
	// Independent oracle: node:crypto HMAC gives the RFC's signature.
	assert.equal(sign('sha256', r.signingInput, key.bytes), RFC_SIGNATURE_B64);
	// The same key typed as text is a different key.
	const asText = parseSecret(RFC_KEY_K, 'text');
	assert.ok(asText.ok && (await verifyHmac(subtle, r.alg, r.signingInput, r.signature, asText.bytes)) === 'invalid');
	// One flipped bit in the key, the payload or the signature breaks it.
	const bad = Uint8Array.from(key.bytes);
	bad[0] ^= 1;
	assert.equal(await verifyHmac(subtle, r.alg, r.signingInput, r.signature, bad), 'invalid');
	assert.equal(await verifyHmac(subtle, r.alg, r.signingInput.replace('eyJpc3', 'eyJpc4'), r.signature, key.bytes), 'invalid');
	const sig = Uint8Array.from(r.signature);
	sig[31] ^= 0x80;
	assert.equal(await verifyHmac(subtle, r.alg, r.signingInput, sig, key.bytes), 'invalid');
});

test('RFC 7515 A.1 key in standard Base64 (with + / and padding) is the same key', () => {
	const std = RFC_KEY_K.replace(/-/g, '+').replace(/_/g, '/') + '==';
	const a = parseSecret(std, 'base64');
	const b = parseSecret(RFC_KEY_K, 'base64');
	assert.ok(a.ok && b.ok && Array.from(a.bytes).join() === Array.from(b.bytes).join());
	assert.equal(parseSecret('not*base64', 'base64').ok, false);
});

test('HS256, HS384 and HS512 against node:crypto, with a text secret', async () => {
	const secret = 'a-very-long-text-secret-for-testing-hmac-sha512-0123456789abcdefghijklmnop';
	for (const [alg, hash] of [['HS256', 'sha256'], ['HS384', 'sha384'], ['HS512', 'sha512']] as const) {
		const input = `${b64json({ alg, typ: 'JWT' })}.${b64json({ sub: '42', exp: 2000000000 })}`;
		const token = `${input}.${sign(hash, input, secret)}`;
		const r = decodeJwt(token);
		assert.ok(r.ok);
		if (!r.ok) continue;
		const key = parseSecret(secret, 'text');
		assert.ok(key.ok);
		if (!key.ok) continue;
		assert.equal(await verifyHmac(subtle, r.alg, r.signingInput, r.signature, key.bytes), 'valid', alg);
		assert.equal(await verifyHmac(subtle, r.alg, r.signingInput, r.signature, new TextEncoder().encode(secret + 'x')), 'invalid', alg);
	}
});

test('verification outcomes without a usable secret or algorithm', async () => {
	const sig = new Uint8Array(32);
	assert.equal(await verifyHmac(subtle, 'HS256', 'a.b', sig, null), 'no-secret');
	assert.equal(await verifyHmac(subtle, 'HS256', 'a.b', sig, new Uint8Array(0)), 'no-secret');
	assert.equal(await verifyHmac(subtle, 'RS256', 'a.b', sig, new Uint8Array(32)), 'unsupported');
	assert.equal(await verifyHmac(subtle, 'none', 'a.b', new Uint8Array(0), new Uint8Array(32)), 'unsigned');
	assert.equal(await verifyHmac(subtle, 'NoNe', 'a.b', new Uint8Array(0), null), 'unsigned');
	assert.equal(await verifyHmac(subtle, null, 'a.b', sig, new Uint8Array(32)), 'unsupported');
});

test('alg none and alg/secret mismatch warnings', () => {
	const none = algorithmWarnings('none', 0, '', 0);
	assert.equal(none.length, 1);
	assert.match(none[0], /unsigned/);
	assert.equal(algorithmWarnings('None', 4, 'secret', 6).length, 4);
	assert.match(algorithmWarnings('RS256', 256, 'secret', 6)[0], /not an HMAC algorithm/);
	assert.deepEqual(algorithmWarnings('RS256', 256, '', 0), []);
	assert.match(algorithmWarnings('HS256', 32, 'short', 5)[0], /40 bits.*at least 256 bits/);
	assert.deepEqual(algorithmWarnings('HS256', 32, 'x'.repeat(32), 32), []);
	assert.match(algorithmWarnings('HS512', 64, 'x'.repeat(32), 32)[0], /at least 512 bits/);
	const pem = algorithmWarnings('HS256', 32, '-----BEGIN PUBLIC KEY-----\nMIIBIjANBg...\n-----END PUBLIC KEY-----', 450);
	assert.match(pem[0], /algorithm-confusion/);
	assert.match(algorithmWarnings('HS256', 20, 'x'.repeat(40), 40)[0], /20 bytes/);
});

test('unsecured example: alg none decodes with an empty signature', () => {
	const r = decodeJwt(UNSECURED_EXAMPLE);
	assert.ok(r.ok);
	if (!r.ok) return;
	assert.equal(r.alg, 'none');
	assert.equal(r.signature.length, 0);
	// RFC 7519 §6.1's unsecured example token decodes too.
	const rfc = decodeJwt('eyJhbGciOiJub25lIn0.eyJpc3MiOiJqb2UiLA0KICJleHAiOjEzMDA4MTkzODAsDQogImh0dHA6Ly9leGFtcGxlLmNvbS9pc19yb290Ijp0cnVlfQ.');
	assert.ok(rfc.ok && rfc.alg === 'none');
});

test('malformed tokens are rejected with clear errors', () => {
	const cases: [string, RegExp][] = [
		['', /Paste a token/],
		['abc', /three parts.*no dots/],
		['a.b', /2 parts.*trailing dot/],
		['a.b.c.d', /4 parts/],
		['a.b.c.d.e', /encrypted JWT \(JWE\)/],
		[`.${RFC_PAYLOAD_B64}.x`, /header segment is empty/],
		[`${RFC_HEADER_B64}..x`, /payload segment is empty/],
		[`eyJhbGciOiJIUzI1NiJ9+.${RFC_PAYLOAD_B64}.x`, /'\+'.*standard Base64.*base64url/],
		[`eyJhbG/iOiJIUzI1NiJ9.${RFC_PAYLOAD_B64}.x`, /'\/'/],
		[`eyJhbGciOiJIUzI1NiJ9.${RFC_PAYLOAD_B64}.ab$c`, /signature contains '\$' at character 3/],
		[`eyJhbGciOiJIUzI1NiJ9a.${RFC_PAYLOAD_B64}.x`, /21 characters long/],
		[`e=yJ.${RFC_PAYLOAD_B64}.x`, /'=' in the middle/],
		[`${encodeBase64Url(new Uint8Array([0xff, 0xfe, 0x00]))}.${RFC_PAYLOAD_B64}.x`, /not valid UTF-8/],
		[`${encodeBase64Url(new TextEncoder().encode('{"alg":'))}.${RFC_PAYLOAD_B64}.x`, /header decodes to text that is not valid JSON.*It starts: "\{\\"alg\\":"/],
		[`${b64json([1, 2])}.${RFC_PAYLOAD_B64}.x`, /header must be a JSON object, but it decodes to an array/],
		[`${RFC_HEADER_B64}.${b64json('hello')}.x`, /payload must be a JSON object, but it decodes to a string/],
		[`${RFC_HEADER_B64}.${b64json(null)}.x`, /decodes to null/],
	];
	for (const [token, message] of cases) {
		const r = decodeJwt(token);
		assert.equal(r.ok, false, token);
		if (!r.ok) assert.match(r.message, message, token);
	}
});

test('tolerated input: Bearer prefix, whitespace, padding — each with a note', () => {
	const bearer = decodeJwt(`Bearer ${RFC7515_TOKEN}`);
	assert.ok(bearer.ok && /Bearer/.test(bearer.warnings[0]));
	const header = decodeJwt(`Authorization: Bearer ${RFC7515_TOKEN}`);
	assert.ok(header.ok);
	const wrapped = decodeJwt(RFC7515_TOKEN.slice(0, 50) + '\n  ' + RFC7515_TOKEN.slice(50));
	assert.ok(wrapped.ok && /whitespace/.test(wrapped.warnings[0]));
	const padded = decodeJwt(`${RFC_HEADER_B64}.${RFC_PAYLOAD_B64}==.${RFC_SIGNATURE_B64}=`);
	assert.ok(padded.ok);
	if (padded.ok) assert.equal(padded.warnings.length, 2);
	assert.equal(decodeJwt(`${RFC_HEADER_B64}===.${RFC_PAYLOAD_B64}.x`).ok, false);
	const noAlg = decodeJwt(`${b64json({ typ: 'JWT' })}.${RFC_PAYLOAD_B64}.`);
	assert.ok(noAlg.ok && noAlg.alg === null && /no "alg"/.test(noAlg.warnings[0]));
});

test('base64url round trip for every length', () => {
	for (let n = 0; n < 70; n++) {
		const bytes = Uint8Array.from({ length: n }, (_, k) => (k * 37 + n) & 0xff);
		const enc = encodeBase64Url(bytes);
		assert.equal(enc, Buffer.from(bytes).toString('base64url'));
		const dec = decodeBase64Url(enc, 'x');
		assert.ok(dec.ok && Array.from(dec.bytes).join() === Array.from(bytes).join(), String(n));
	}
});

// Oracle: tokens issued by the Ruby jwt gem (as Devise-JWT and most Rails apps do), when installed.
const hasJwtGem = spawnSync('ruby', ['-rjwt', '-e', 'exit 0']).status === 0;

test('tokens from the Ruby jwt gem verify here', { skip: hasJwtGem ? false : 'the jwt gem is not installed' }, async () => {
	const secret = 'devise-jwt-secret-key-that-is-long-enough-for-hs512-signing-0123456789';
	const script = 'require "jwt"; puts %w[HS256 HS384 HS512].map { |a| JWT.encode({ "sub" => "42", "scp" => "user", "iat" => 1764676800, "exp" => 1764680400, "jti" => "abc" }, ARGV[0], a) }';
	const run = spawnSync('ruby', ['-e', script, secret], { encoding: 'utf8' });
	assert.equal(run.status, 0, run.stderr);
	const tokens = run.stdout.trim().split('\n');
	assert.equal(tokens.length, 3);
	for (const token of tokens) {
		const r = decodeJwt(token);
		assert.ok(r.ok);
		if (!r.ok) continue;
		assert.equal(r.payload.sub, '42');
		assert.equal(checkTimes(r.payload, 1764676800 * 1000 + 60_000).lifetime, 3600);
		const key = parseSecret(secret, 'text');
		assert.ok(key.ok);
		if (key.ok) assert.equal(await verifyHmac(subtle, r.alg, r.signingInput, r.signature, key.bytes), 'valid', r.alg ?? '');
	}
});

// --- Claims and time ---------------------------------------------------------------------

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0); // 2026-12-02 12:00:00 UTC

test('RFC example claims: exp shown in UTC and local time; expired relative to the injected now', () => {
	const r = decodeJwt(RFC7515_TOKEN);
	assert.ok(r.ok);
	if (!r.ok) return;
	const rows = claimRows(r.payload, NOW, 'America/New_York');
	assert.deepEqual(rows.map((x) => x.name), ['iss', 'exp', 'http://example.com/is_root']);
	assert.equal(rows[0].value, '"joe"');
	assert.equal(rows[0].label, 'Issuer');
	const exp = rows[1];
	assert.equal(exp.time?.utc, '2011-03-22 18:43:00 UTC');
	assert.equal(exp.time?.local, 'Tue, 22 Mar 2011, 14:43 (America/New_York)');
	assert.equal(exp.time?.relative, '15 years 258 days ago');
	const t = checkTimes(r.payload, NOW);
	assert.equal(t.state, 'expired');
	assert.equal(t.summary, 'Expired 15 years 258 days ago (exp 2011-03-22 18:43:00 UTC).');
	// The same token checked at a time before its exp is valid.
	assert.equal(checkTimes(r.payload, Date.UTC(2011, 2, 22, 18, 0, 0)).state, 'valid');
});

test('exp boundary: expired at exactly exp; leeway extends it; nbf boundary', () => {
	const exp = NOW / 1000;
	assert.equal(checkTimes({ exp }, NOW).state, 'expired');
	assert.equal(checkTimes({ exp: exp + 1 }, NOW).state, 'valid');
	assert.equal(checkTimes({ exp: exp - 30 }, NOW, 30).state, 'expired');
	const grace = checkTimes({ exp: exp - 29 }, NOW, 30);
	assert.equal(grace.state, 'valid');
	assert.match(grace.summary, /Within the leeway/);
	assert.equal(checkTimes({ nbf: exp }, NOW).state, 'no-expiry');
	assert.equal(checkTimes({ nbf: exp + 1, exp: exp + 3600 }, NOW).state, 'not-yet-valid');
	assert.equal(checkTimes({ nbf: exp + 30, exp: exp + 3600 }, NOW, 30).state, 'valid');
	assert.match(checkTimes({ nbf: exp + 7200, exp: exp + 9000 }, NOW).summary, /^Not valid yet: usable in 2 hours/);
});

test('Devise-JWT shaped token: one-hour lifetime, valid, expiring in 59 minutes', () => {
	const iat = NOW / 1000 - 60;
	const p = { sub: '42', scp: 'user', aud: null, iat, exp: iat + 3600, jti: 'b9f2c1' };
	const t = checkTimes(p, NOW);
	assert.equal(t.state, 'valid');
	assert.equal(t.lifetime, 3600);
	assert.match(t.summary, /^Not expired: expires in 59 minutes/);
	const rows = claimRows(p, NOW, 'UTC');
	assert.equal(rows.find((x) => x.name === 'scp')?.label, 'Scope (Devise-JWT)');
	assert.equal(rows.find((x) => x.name === 'iat')?.time?.relative, '1 minute ago');
	assert.match(rows.find((x) => x.name === 'aud')?.note ?? '', /string or an array/);
});

test('bad time claims: strings, milliseconds, nonsense, iat in the future, no exp', () => {
	const s = checkTimes({ exp: '1700000000' }, NOW);
	assert.equal(s.state, 'bad-claim');
	assert.match(s.warnings[0], /is a string/);
	const ms = checkTimes({ exp: NOW + 3_600_000 }, NOW);
	assert.equal(ms.state, 'valid');
	assert.match(ms.warnings[0], /looks like milliseconds/);
	assert.equal(checkTimes({ exp: true }, NOW).state, 'bad-claim');
	assert.match(checkTimes({ exp: 1e20 }, NOW).warnings[0], /too large/);
	assert.match(checkTimes({ iat: NOW / 1000 + 600, exp: NOW / 1000 + 4200 }, NOW).warnings[0], /10 minutes in the future/);
	const none = checkTimes({ sub: 'x' }, NOW);
	assert.equal(none.state, 'no-expiry');
	assert.match(none.warnings[0], /never expires/);
	assert.match(checkTimes({ iat: 100, exp: 50 }, 0).warnings.join(' '), /never valid/);
	const rows = claimRows({ exp: 1e20, nbf: 'soon' }, NOW, 'UTC');
	assert.equal(rows[0].time, null);
	assert.equal(rows[1].time, null);
});

test('formatSpan', () => {
	assert.equal(formatSpan(0.2), 'less than a second');
	assert.equal(formatSpan(1), '1 second');
	assert.equal(formatSpan(59), '59 seconds');
	assert.equal(formatSpan(3600), '1 hour');
	assert.equal(formatSpan(3660), '1 hour 1 minute');
	assert.equal(formatSpan(3605), '1 hour');
	assert.equal(formatSpan(-90061), '1 day 1 hour');
	assert.equal(formatSpan(31_536_000 * 2 + 86_400 * 3), '2 years 3 days');
});

test('no output contains NaN, Infinity or undefined', () => {
	const payloads = [{ exp: Number.NaN }, { exp: null }, { iat: -1 }, { exp: 0, nbf: 0, iat: 0 }, { aud: ['a', 'b'], nested: { x: undefined } }];
	for (const p of payloads) {
		const t = checkTimes(p as Record<string, unknown>, NOW);
		const rows = claimRows(p as Record<string, unknown>, NOW, 'UTC');
		const text = [t.summary, ...t.warnings, ...rows.flatMap((r) => [r.value, r.note ?? '', r.time?.utc ?? '', r.time?.local ?? '', r.time?.relative ?? ''])].join(' ');
		assert.doesNotMatch(text, /NaN|Infinity|undefined/, JSON.stringify(p));
	}
});
