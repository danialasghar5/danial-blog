// Cloudflare Worker for danialasghar.com. The site is static: wrangler.toml
// routes ONLY /api/* here (assets.run_worker_first); every page and asset is
// served straight from ./dist without touching this code.
//
// GET /api/rails-news/ (with or without the trailing slash) → latest official Ruby + Rails news as JSON, built from two
// fixed feed URLs (src/lib/ruby-news.js), cached at the edge for 6 hours. The
// homepage ticker renders build-time items first and only swaps in these.
//
// Responses from a Worker do not get public/_headers, so security headers are
// set here explicitly.

import { fetchNews } from '../src/lib/ruby-news.js';

const EDGE_TTL = 6 * 60 * 60; // seconds
const SECURITY_HEADERS = {
	'x-content-type-options': 'nosniff',
	'referrer-policy': 'strict-origin-when-cross-origin',
	'strict-transport-security': 'max-age=300',
	'cross-origin-resource-policy': 'same-origin',
	'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
};

const json = (body, status, extra = {}) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...extra },
	});

async function railsNews(request, ctx) {
	const cache = typeof caches !== 'undefined' ? caches.default : null;
	const key = new Request(new URL('/api/rails-news/', request.url).toString(), { method: 'GET' });
	const hit = cache && (await cache.match(key));
	if (hit) return hit;

	const items = await fetchNews(fetch, { init: { cf: { cacheTtl: EDGE_TTL, cacheEverything: true } } });
	if (items.length === 0) {
		// Upstream down: short-lived empty answer; the page keeps its build-time items.
		return json({ items: [] }, 503, { 'cache-control': 'no-store' });
	}
	const res = json({ items, fetchedAt: new Date().toISOString() }, 200, {
		'cache-control': `public, max-age=3600, s-maxage=${EDGE_TTL}`,
	});
	if (cache) ctx.waitUntil(cache.put(key, res.clone()));
	return res;
}

export default {
	async fetch(request, env, ctx) {
		const { pathname } = new URL(request.url);
		// The zone adds a trailing slash to every path (301) before this Worker runs,
		// so routes are matched with or without it.
		const route = pathname.replace(/\/+$/, '');
		if (route === '/api/rails-news') {
			if (request.method !== 'GET' && request.method !== 'HEAD') {
				return json({ error: 'Method not allowed' }, 405, { allow: 'GET, HEAD' });
			}
			return railsNews(request, ctx);
		}
		if (pathname.startsWith('/api/')) return json({ error: 'Not found' }, 404);
		// Not expected (only /api/* runs the Worker first), but never break the site.
		return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
	},
};
