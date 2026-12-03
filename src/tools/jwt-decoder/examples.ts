// Example tokens for the widget's buttons. Both are public test values, not secrets.
import { encodeBase64Url } from './decode.ts';

/**
 * RFC 7515 Appendix A.1 (also RFC 7519 §3.1): an HS256 JWS with the header
 * {"typ":"JWT",CRLF "alg":"HS256"} and the claims {"iss":"joe", "exp":1300819380,
 * "http://example.com/is_root":true}. https://www.rfc-editor.org/rfc/rfc7515#appendix-A.1
 */
export const RFC7515_TOKEN =
	'eyJ0eXAiOiJKV1QiLA0KICJhbGciOiJIUzI1NiJ9.eyJpc3MiOiJqb2UiLA0KICJleHAiOjEzMDA4MTkzODAsDQogImh0dHA6Ly9leGFtcGxlLmNvbS9pc19yb290Ijp0cnVlfQ.dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';

/** The A.1 symmetric key: the JWK "k" value, base64url-encoded (64 bytes). */
export const RFC7515_KEY = 'AyM1SysPpbyDfgZld3umj1qzKObwVMkoqQ-EstJQLr_T-1qS0gZH75aKtMN3Yj0iPS4hcgUuTwjAzZr1Z9CAow';

const segment = (value: unknown) => encodeBase64Url(new TextEncoder().encode(JSON.stringify(value)));

/** An unsecured token (alg "none", empty signature) claiming admin rights: what never to accept. */
export const UNSECURED_EXAMPLE = `${segment({ alg: 'none', typ: 'JWT' })}.${segment({ sub: '42', admin: true, iat: 1764590400, exp: 4102444800 })}.`;
