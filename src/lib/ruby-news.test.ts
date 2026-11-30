import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanTitle, fetchNews, mergeNews, parseAtom, parseFeed, parseRss, safeUrl } from './ruby-news.js';
import worker from '../../worker/index.js';

// Shapes copied from the live feeds (2026-11-30), trimmed.
const ATOM = `<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom">
<entry><title type="html">credentials:keys, bulk Action Text, and more!</title>
<link href="https://rubyonrails.org/2026/11/27/this-week-in-rails" rel="alternate" type="text/html" title="x" />
<published>2026-11-27T00:00:00+00:00</published><updated>2026-11-27T00:00:00+00:00</updated></entry>
<entry><title type="html">Rails 8.1.2 &amp;amp; 8.0.4 have been released</title>
<link href="https://rubyonrails.org/2026/11/10/rails-8-1-2" rel="alternate" type="text/html" />
<published>2026-11-10T00:00:00+00:00</published></entry>
<entry><title>Evil</title><link href="https://evil.example.com/x" rel="alternate"/><published>2026-11-29T00:00:00Z</published></entry>
</feed>`;

const RSS = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Ruby News</title>
<item><title>Ruby 4.0.10 Released</title><description>&lt;p&gt;x&lt;/p&gt;</description>
<pubDate>Tue, 18 Nov 2026 00:00:00 +0000</pubDate>
<link>https://www.ruby-lang.org/en/news/2026/11/18/ruby-4-0-10-released/</link></item>
<item><title><![CDATA[Security advisories: <b>Regexp</b>]]></title>
<pubDate>Tue, 18 Nov 2026 00:00:01 +0000</pubDate>
<link>https://www.ruby-lang.org/en/news/2026/11/18/advisories/</link></item>
<item><title>javascript link</title><pubDate>Tue, 18 Nov 2026 00:00:00 +0000</pubDate><link>javascript:alert(1)</link></item>
</channel></rss>`;

test('parses the Rails Atom feed, drops off-site links, decodes entities', () => {
	const items = parseAtom(ATOM, 'Rails');
	assert.equal(items.length, 2);
	assert.deepEqual(items[0], {
		source: 'Rails',
		title: 'credentials:keys, bulk Action Text, and more!',
		url: 'https://rubyonrails.org/2026/11/27/this-week-in-rails',
		date: '2026-11-27T00:00:00.000Z',
	});
	assert.equal(items[1].title, 'Rails 8.1.2 & 8.0.4 have been released');
});

test('parses the Ruby RSS feed, strips CDATA/tags, refuses non-https links', () => {
	const items = parseRss(RSS, 'Ruby');
	assert.deepEqual(items.map((i) => i.title), ['Ruby 4.0.10 Released', 'Security advisories: Regexp']);
	assert.equal(parseFeed(RSS, 'Ruby').length, 2);
	assert.equal(parseFeed(ATOM, 'Rails').length, 2);
});

test('safeUrl and cleanTitle', () => {
	assert.equal(safeUrl('http://rubyonrails.org/x'), null);
	assert.equal(safeUrl('https://rubyonrails.org.evil.com/x'), null);
	assert.equal(safeUrl('not a url'), null);
	assert.equal(cleanTitle('&lt;script&gt;alert(1)&lt;/script&gt;Hi'), 'alert(1)Hi');
	assert.equal(cleanTitle('x'.repeat(200)).length, 140);
});

test('mergeNews: newest first, de-duplicated, capped, both sources represented', () => {
	const rails = Array.from({ length: 8 }, (_, i) => ({ source: 'Rails', title: `r${i}`, url: `https://rubyonrails.org/${i}`, date: `2026-11-${String(28 - i).padStart(2, '0')}T00:00:00.000Z` }));
	const ruby = [{ source: 'Ruby', title: 'old ruby', url: 'https://www.ruby-lang.org/a', date: '2026-01-01T00:00:00.000Z' }];
	const merged = mergeNews([rails, ruby, rails], 6);
	assert.equal(merged.length, 6);
	assert.ok(merged.some((i) => i.source === 'Ruby'), 'old Ruby item still shown');
	assert.equal(new Set(merged.map((i) => i.url)).size, 6);
	assert.deepEqual([...merged].sort((a, b) => b.date.localeCompare(a.date)), merged);
});

test('fetchNews tolerates a failing feed', async () => {
	const fakeFetch = async (url: string) =>
		url.includes('rubyonrails') ? new Response(ATOM) : Promise.reject(new Error('network down'));
	const items = await fetchNews(fakeFetch as typeof fetch);
	assert.deepEqual(items.map((i) => i.source), ['Rails', 'Rails']);
});

test('worker: GET /api/rails-news returns JSON items with cache and security headers', async () => {
	const realFetch = globalThis.fetch;
	globalThis.fetch = (async (input: RequestInfo | URL) =>
		new Response(String(input).includes('rubyonrails') ? ATOM : RSS)) as typeof fetch;
	try {
		const ctx = { waitUntil() {} };
		const res = await worker.fetch(new Request('https://danialasghar.com/api/rails-news'), {}, ctx);
		assert.equal(res.status, 200);
		assert.match(res.headers.get('content-type') ?? '', /application\/json/);
		assert.match(res.headers.get('cache-control') ?? '', /max-age=/);
		assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
		const body = (await res.json()) as { items: { url: string }[] };
		assert.equal(body.items.length, 4);
		assert.ok(body.items.every((i) => i.url.startsWith('https://')));

		// Production adds a trailing slash (zone 301) before the Worker runs.
		const slashed = await worker.fetch(new Request('https://danialasghar.com/api/rails-news/'), {}, ctx);
		assert.equal(slashed.status, 200);
		assert.equal(((await slashed.json()) as { items: unknown[] }).items.length, 4);

		const post = await worker.fetch(new Request('https://danialasghar.com/api/rails-news', { method: 'POST' }), {}, ctx);
		assert.equal(post.status, 405);
		const other = await worker.fetch(new Request('https://danialasghar.com/api/nope'), {}, ctx);
		assert.equal(other.status, 404);
	} finally {
		globalThis.fetch = realFetch;
	}
});
