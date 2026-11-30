// Official Ruby and Rails news for the homepage ticker. Plain JS (no TS) so the
// same module runs at build time in Astro and inside the Cloudflare Worker
// (worker/index.js) without a build step. Pure functions only.
//
// Sources (fixed — never user-supplied):
//   Rails: https://rubyonrails.org/feed.xml           (Atom, Jekyll)
//   Ruby:  https://www.ruby-lang.org/en/feeds/news.rss (RSS 2.0)

export const FEEDS = [
	{ source: 'Rails', url: 'https://rubyonrails.org/feed.xml' },
	{ source: 'Ruby', url: 'https://www.ruby-lang.org/en/feeds/news.rss' },
];

// Only links to the official sites are ever rendered.
const ALLOWED_HOSTS = new Set(['rubyonrails.org', 'www.ruby-lang.org']);
export const NEWS_LIMIT = 6;
const TITLE_MAX = 140;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(text) {
	return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
		if (e[0] === '#') {
			const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
			return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
		}
		return ENTITIES[e.toLowerCase()] ?? m;
	});
}

/** Plain text: CDATA unwrapped, tags removed, entities decoded, whitespace collapsed. */
export function cleanTitle(raw) {
	// Atom `type="html"` titles are escaped twice (XML, then HTML), so decode and
	// strip twice. Output is only ever set as textContent, never as HTML.
	const once = decode(raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, ''));
	const text = decode(once.replace(/<[^>]*>/g, ''))
		.replace(/<[^>]*>/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	return text.length > TITLE_MAX ? `${text.slice(0, TITLE_MAX - 1).trimEnd()}…` : text;
}

/** https URL on an allowed host, or null. */
export function safeUrl(raw) {
	try {
		const url = new URL(decode(raw.trim()));
		return url.protocol === 'https:' && ALLOWED_HOSTS.has(url.hostname) ? url.toString() : null;
	} catch {
		return null;
	}
}

const tag = (xml, name) => xml.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i'))?.[1] ?? '';

function item(source, title, url, date) {
	const t = cleanTitle(title);
	const u = safeUrl(url);
	const d = new Date(date.trim());
	return t && u && !Number.isNaN(d.getTime()) ? { source, title: t, url: u, date: d.toISOString() } : null;
}

/** Atom feed (rubyonrails.org): <entry><title/><link href/><published|updated/>. */
export function parseAtom(xml, source) {
	return [...xml.matchAll(/<entry\b[\s\S]*?<\/entry>/gi)]
		.map(([entry]) => {
			const link =
				entry.match(/<link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i)?.[1] ??
				entry.match(/<link\b[^>]*href=["']([^"']+)["']/i)?.[1] ??
				'';
			return item(source, tag(entry, 'title'), link, tag(entry, 'published') || tag(entry, 'updated'));
		})
		.filter(Boolean);
}

/** RSS 2.0 feed (ruby-lang.org): <item><title/><link/><pubDate/>. */
export function parseRss(xml, source) {
	return [...xml.matchAll(/<item\b[\s\S]*?<\/item>/gi)]
		.map(([entry]) => item(source, tag(entry, 'title'), tag(entry, 'link'), tag(entry, 'pubDate')))
		.filter(Boolean);
}

export function parseFeed(xml, source) {
	return /<feed\b/i.test(xml) ? parseAtom(xml, source) : parseRss(xml, source);
}

/**
 * Newest first, de-duplicated by URL, capped at `limit`, and balanced so one
 * busy feed cannot crowd the other out entirely (at least 2 from each when
 * both have items).
 */
export function mergeNews(lists, limit = NEWS_LIMIT) {
	const byDate = (a, b) => b.date.localeCompare(a.date);
	const sorted = lists.map((list) => [...list].sort(byDate));
	const picked = new Map(); // url → item (de-duplicates)
	for (const list of sorted) for (const i of list.slice(0, 2)) picked.set(i.url, i);
	for (const i of sorted.flat().sort(byDate)) {
		if (picked.size >= limit) break;
		picked.set(i.url, i);
	}
	return [...picked.values()].sort(byDate).slice(0, limit);
}

/** Fetch and merge both feeds. `fetchImpl` is injected (Astro build or Worker). */
export async function fetchNews(fetchImpl, { timeoutMs = 5000, init = {} } = {}) {
	const lists = await Promise.all(
		FEEDS.map(async ({ source, url }) => {
			try {
				const res = await fetchImpl(url, {
					...init,
					headers: { accept: 'application/atom+xml, application/rss+xml, application/xml;q=0.9', 'user-agent': 'danialasghar.com news ticker' },
					signal: AbortSignal.timeout(timeoutMs),
				});
				return res.ok ? parseFeed(await res.text(), source) : [];
			} catch {
				return [];
			}
		}),
	);
	return mergeNews(lists);
}
