#!/usr/bin/env node
// Technical SEO audit of the built site. No dependencies. Run after `astro build`:
//
//   node scripts/seo-audit.mjs                 # audit dist/
//   node scripts/seo-audit.mjs --dist out      # another output directory
//   node scripts/seo-audit.mjs --quiet         # defects only, no per-page table
//
// Per page: <title> length (>60 flagged), meta description length (>155 flagged;
// the roadmap allows up to 160 on /tools/*, so both thresholds are reported),
// duplicate titles/descriptions across pages, H1 count ≠ 1, missing canonical,
// canonical ≠ the page's own URL, og:image not present in dist/, JSON-LD that
// does not parse, FAQPage questions with no matching visible <h2>/<h3>,
// BreadcrumbList items whose URL has no file in dist/, internal links (href
// starting with "/") that resolve to no file (dead links), internal links that
// only resolve after a redirect (missing trailing slash), pages nobody links to
// (orphans), pages missing from the sitemap, sitemap entries with no file, and
// <lastmod> values that are unparseable, in the future or older than the web.
//
// Exit codes: 0 no defects, 1 defects found, 2 setup error. Warnings never fail.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const valueOf = (name) => {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : undefined;
};
const DIST = valueOf('--dist') ?? 'dist';
const QUIET = flag('--quiet');

const TITLE_MAX = 60;
const DESC_MAX = 155;
const DESC_MAX_TOOLS = 160; // TOOLS_ROADMAP.md §14.1
const SKIP_LINK_PREFIXES = ['/api/']; // Worker routes: no file in dist/ by design
const NOT_A_PAGE = new Set(['/404.html']); // served by not_found_handling, never linked or in the sitemap

if (!existsSync(DIST)) {
	console.error(`seo-audit: ${DIST}/ not found — run \`astro build\` first.`);
	process.exit(2);
}

// --- HTML helpers (same conventions as seo-regression.mjs) -------------------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(text) {
	return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
		if (e[0] === '#') {
			const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
			return Number.isNaN(code) ? m : String.fromCodePoint(code);
		}
		return ENTITIES[e.toLowerCase()] ?? m;
	});
}
function attrs(tag) {
	const out = {};
	const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
	const body = tag.replace(/^<\s*[\w-]+/, '').replace(/\/?>$/, '');
	for (const m of body.matchAll(re)) out[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '');
	return out;
}
// Visible text of a fragment: drop the autolink "#" anchors, then every tag.
const text = (html) =>
	decode(
		html
			.replace(/<a\b[^>]*class="[^"]*heading-anchor[^"]*"[^>]*>[\s\S]*?<\/a>/gi, '')
			.replace(/<[^>]*>/g, ''),
	)
		.replace(/\s+/g, ' ')
		.trim();
const norm = (s) => text(s).toLowerCase().replace(/[\s’'"“”?.!,:;]+/g, ' ').trim();

function walk(dir) {
	const out = [];
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) out.push(...walk(p));
		else out.push(p);
	}
	return out;
}
const toPath = (file) => {
	const r = '/' + relative(DIST, file).split(sep).join('/');
	return r.endsWith('/index.html') ? r.slice(0, -'index.html'.length) : r;
};

// A URL path → does dist/ hold it? Returns 'ok' | 'redirect' (needs a trailing
// slash) | 'missing'. Query strings and fragments are stripped by the caller.
function resolve(pathname) {
	const p = decodeURIComponent(pathname);
	const direct = join(DIST, p);
	if (p.endsWith('/')) return existsSync(join(direct, 'index.html')) ? 'ok' : 'missing';
	if (existsSync(direct) && statSync(direct).isFile()) return 'ok';
	if (existsSync(join(direct, 'index.html'))) return 'redirect';
	return 'missing';
}

// --- Collect ------------------------------------------------------------------

const htmlFiles = walk(DIST).filter((f) => f.endsWith('.html'));
const pages = new Map();
let site = null;

for (const file of htmlFiles) {
	const html = readFileSync(file, 'utf8');
	const pathname = toPath(file);
	const head = html.match(/<head[\s\S]*?<\/head>/i)?.[0] ?? '';
	const body = html.replace(/<head[\s\S]*?<\/head>/i, '');
	const page = {
		pathname,
		title: text(head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? ''),
		description: null,
		canonical: null,
		ogImage: null,
		robots: null,
		h1: [],
		headings: [], // visible h2/h3 text (normalised), for FAQPage matching
		jsonLd: [],
		jsonLdErrors: [],
		links: [], // internal hrefs from <body> only (head has canonical/alternate, not navigation)
	};
	for (const [tag] of head.matchAll(/<meta\b[^>]*>/gi)) {
		const a = attrs(tag);
		const key = a.property ?? a.name;
		if (key === 'description') page.description = a.content ?? '';
		if (key === 'og:image') page.ogImage = a.content ?? '';
		if (key === 'robots') page.robots = a.content ?? '';
	}
	for (const [tag] of head.matchAll(/<link\b[^>]*>/gi)) {
		const a = attrs(tag);
		if ((a.rel ?? '').split(/\s+/).includes('canonical')) page.canonical = a.href ?? null;
	}
	for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
		if (attrs(`<script ${m[1]}>`).type !== 'application/ld+json') continue;
		try {
			page.jsonLd.push(JSON.parse(m[2]));
		} catch (e) {
			page.jsonLdErrors.push(e.message);
		}
	}
	for (const m of body.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)) {
		if (m[1] === '1') page.h1.push(text(m[2]));
		if (m[1] === '2' || m[1] === '3') page.headings.push(norm(m[2]));
	}
	for (const [tag] of body.matchAll(/<a\b[^>]*>/gi)) {
		const href = attrs(tag).href;
		if (href && href.startsWith('/') && !href.startsWith('//')) page.links.push(href);
	}
	if (!site && page.canonical) {
		try {
			site = new URL(page.canonical).origin;
		} catch {
			/* checked per page below */
		}
	}
	pages.set(pathname, page);
}
site ??= 'https://danialasghar.com';

// Sitemap
const sitemap = new Map(); // pathname → lastmod
const sitemapFiles = readdirSync(DIST).filter((f) => /^sitemap-\d+\.xml$/.test(f));
for (const f of sitemapFiles) {
	const xml = readFileSync(join(DIST, f), 'utf8');
	for (const [, entry] of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
		const loc = decode(entry.match(/<loc>([\s\S]*?)<\/loc>/)?.[1] ?? '').trim();
		const lastmod = entry.match(/<lastmod>([\s\S]*?)<\/lastmod>/)?.[1]?.trim() ?? null;
		if (loc) sitemap.set(new URL(loc).pathname, lastmod);
	}
}

// --- Check --------------------------------------------------------------------

const defects = []; // { page, kind, detail }
const warnings = [];
const defect = (page, kind, detail) => defects.push({ page, kind, detail });
const warning = (page, kind, detail) => warnings.push({ page, kind, detail });

// Everything with a JSON-LD @type, walking @graph and nested arrays.
function* nodes(value) {
	if (Array.isArray(value)) for (const v of value) yield* nodes(v);
	else if (value && typeof value === 'object') {
		if (value['@type']) yield value;
		for (const v of Object.values(value)) if (v && typeof v === 'object') yield* nodes(v);
	}
}
const hasType = (node, type) => [].concat(node['@type']).includes(type);

const inbound = new Map([...pages.keys()].map((p) => [p, new Set()]));
const byTitle = new Map();
const byDescription = new Map();

for (const page of pages.values()) {
	const p = page.pathname;
	const isTool = p.startsWith('/tools/');
	const isReal = !NOT_A_PAGE.has(p);
	const ownUrl = `${site}${p}`;

	// Title and description
	if (!page.title) defect(p, 'title', 'missing <title>');
	else if (page.title.length > TITLE_MAX) defect(p, 'title-length', `${page.title.length} chars (>${TITLE_MAX}): "${page.title}"`);
	if (page.description === null) defect(p, 'description', 'missing meta description');
	else {
		const n = page.description.length;
		if (n > DESC_MAX_TOOLS) defect(p, 'description-length', `${n} chars (>${DESC_MAX_TOOLS})`);
		else if (n > DESC_MAX) (isTool ? warning : defect)(p, 'description-length', `${n} chars (>${DESC_MAX}${isTool ? `, within the ${DESC_MAX_TOOLS} allowed on /tools/*` : ''})`);
	}
	if (isReal) {
		if (page.title) (byTitle.get(page.title) ?? byTitle.set(page.title, []).get(page.title)).push(p);
		if (page.description) (byDescription.get(page.description) ?? byDescription.set(page.description, []).get(page.description)).push(p);
	}
	if (page.robots && /noindex/i.test(page.robots) && isReal) warning(p, 'robots', `noindex: "${page.robots}"`);

	// H1
	if (page.h1.length !== 1) defect(p, 'h1-count', `${page.h1.length} <h1> element(s)${page.h1.length ? `: ${page.h1.map((h) => `"${h}"`).join(', ')}` : ''}`);

	// Canonical
	if (!page.canonical) defect(p, 'canonical', 'missing <link rel="canonical">');
	else if (isReal && page.canonical !== ownUrl) defect(p, 'canonical-mismatch', `canonical ${page.canonical} ≠ ${ownUrl}`);

	// og:image
	if (!page.ogImage) defect(p, 'og-image', 'missing og:image');
	else {
		try {
			const u = new URL(page.ogImage, site);
			if (u.origin === site && resolve(u.pathname) !== 'ok') defect(p, 'og-image-missing', `${u.pathname} not in ${DIST}/`);
		} catch {
			defect(p, 'og-image', `unparseable og:image "${page.ogImage}"`);
		}
	}

	// JSON-LD
	for (const e of page.jsonLdErrors) defect(p, 'json-ld-parse', e);
	for (const block of page.jsonLd) {
		for (const node of nodes(block)) {
			if (hasType(node, 'FAQPage')) {
				for (const q of [].concat(node.mainEntity ?? [])) {
					const name = typeof q?.name === 'string' ? q.name : '';
					if (!name) defect(p, 'faq-schema', 'FAQPage question without a name');
					else if (!page.headings.includes(norm(name))) {
						// A heading that starts with the question ("Why …? The five windows") still shows it.
						if (page.headings.some((h) => h.startsWith(norm(name)))) warning(p, 'faq-partial', `FAQPage question is only a prefix of its <h2>/<h3>: "${name}"`);
						else defect(p, 'faq-not-visible', `FAQPage question has no matching <h2>/<h3>: "${name}"`);
					}
				}
			}
			if (hasType(node, 'BreadcrumbList')) {
				for (const item of [].concat(node.itemListElement ?? [])) {
					const href = typeof item?.item === 'string' ? item.item : item?.item?.['@id'];
					if (!href) {
						defect(p, 'breadcrumb-schema', `BreadcrumbList item ${item?.position ?? '?'} has no URL`);
						continue;
					}
					try {
						const u = new URL(href, site);
						if (u.origin === site && resolve(u.pathname) !== 'ok') defect(p, 'breadcrumb-dead', `BreadcrumbList item ${u.pathname} has no file in ${DIST}/`);
					} catch {
						defect(p, 'breadcrumb-schema', `unparseable BreadcrumbList URL "${href}"`);
					}
				}
			}
		}
	}

	// Internal links
	const seenDead = new Set();
	for (const href of page.links) {
		const clean = href.split('#')[0].split('?')[0];
		if (!clean || SKIP_LINK_PREFIXES.some((pre) => clean.startsWith(pre))) continue;
		const state = resolve(clean);
		if (state === 'ok') {
			const target = clean.endsWith('/') ? clean : clean;
			if (inbound.has(target) && target !== p) inbound.get(target).add(p);
		} else if (state === 'redirect') {
			if (!seenDead.has(href)) warning(p, 'link-redirect', `${href} resolves only via a trailing-slash redirect`);
			seenDead.add(href);
			const target = `${clean}/`;
			if (inbound.has(target) && target !== p) inbound.get(target).add(p);
		} else if (!seenDead.has(href)) {
			defect(p, 'dead-link', `${href} → no file in ${DIST}/`);
			seenDead.add(href);
		}
	}
}

// Duplicates
for (const [title, list] of byTitle) if (list.length > 1) defect(list.join(', '), 'duplicate-title', `"${title}"`);
for (const [desc, list] of byDescription) if (list.length > 1) defect(list.join(', '), 'duplicate-description', `"${desc.slice(0, 80)}${desc.length > 80 ? '…' : ''}"`);

// Orphans and sitemap coverage
const now = Date.now();
for (const p of pages.keys()) {
	if (NOT_A_PAGE.has(p)) continue;
	if (inbound.get(p).size === 0) defect(p, 'orphan', 'no other page links here');
	if (sitemapFiles.length && !sitemap.has(p)) defect(p, 'sitemap-missing', 'built page not in the sitemap');
}
for (const [p, lastmod] of sitemap) {
	if (!pages.has(p)) defect(p, 'sitemap-stale', 'sitemap URL has no file in dist/');
	if (lastmod !== null) {
		const t = Date.parse(lastmod);
		if (Number.isNaN(t)) defect(p, 'sitemap-lastmod', `unparseable <lastmod> "${lastmod}"`);
		else if (t > now + 86_400_000) defect(p, 'sitemap-lastmod', `<lastmod> ${lastmod} is in the future`);
		else if (t < Date.UTC(2000, 0, 1)) defect(p, 'sitemap-lastmod', `<lastmod> ${lastmod} is implausibly old`);
	}
}
if (sitemapFiles.length === 0) defect('(site)', 'sitemap-missing', `no sitemap-N.xml in ${DIST}/`);
if (!existsSync(join(DIST, 'robots.txt'))) defect('(site)', 'robots', 'no robots.txt in dist/');
else {
	const robots = readFileSync(join(DIST, 'robots.txt'), 'utf8');
	if (!/^Sitemap:\s*\S+/im.test(robots)) warning('(site)', 'robots', 'robots.txt has no Sitemap: line');
	if (/^Disallow:\s*\/\s*$/im.test(robots)) defect('(site)', 'robots', 'robots.txt disallows the whole site');
}
if (!existsSync(join(DIST, '404.html'))) warning('(site)', '404', 'no dist/404.html (Cloudflare not_found_handling needs it)');

// --- Report -------------------------------------------------------------------

const sorted = [...pages.values()].sort((a, b) => a.pathname.localeCompare(b.pathname));
if (!QUIET) {
	console.log(`seo-audit: ${sorted.length} pages in ${DIST}/, ${sitemap.size} sitemap URLs\n`);
	console.log('path | title (len) | description (len) | h1 | canonical | og:image | json-ld | inbound links');
	for (const pg of sorted) {
		const t = pg.title.length;
		const d = pg.description?.length ?? 0;
		const canon = !pg.canonical ? 'MISSING' : pg.canonical === `${site}${pg.pathname}` ? 'ok' : 'MISMATCH';
		let og = 'MISSING';
		if (pg.ogImage) {
			try {
				const u = new URL(pg.ogImage, site);
				og = u.origin !== site ? 'external' : resolve(u.pathname) === 'ok' ? 'ok' : 'MISSING FILE';
			} catch {
				og = 'INVALID';
			}
		}
		const ld = pg.jsonLdErrors.length ? `${pg.jsonLd.length} ok / ${pg.jsonLdErrors.length} BAD` : `${pg.jsonLd.length}`;
		const flagT = t > TITLE_MAX ? '!' : '';
		const flagD = d > (pg.pathname.startsWith('/tools/') ? DESC_MAX_TOOLS : DESC_MAX) ? '!' : d > DESC_MAX ? '~' : '';
		console.log(`${pg.pathname} | ${t}${flagT} | ${d}${flagD} | ${pg.h1.length} | ${canon} | ${og} | ${ld} | ${inbound.get(pg.pathname)?.size ?? 0}`);
	}
	console.log('');
}

const group = (list) => {
	const out = new Map();
	for (const d of list) (out.get(d.kind) ?? out.set(d.kind, []).get(d.kind)).push(d);
	return out;
};
if (defects.length) {
	console.log(`Defects (${defects.length}):`);
	for (const [kind, list] of group(defects)) {
		console.log(`  ${kind} (${list.length})`);
		for (const d of list) console.log(`    ✕ ${d.page} — ${d.detail}`);
	}
} else console.log('Defects: none');
if (warnings.length) {
	console.log(`\nWarnings (${warnings.length}):`);
	for (const [kind, list] of group(warnings)) {
		console.log(`  ${kind} (${list.length})`);
		for (const w of list) console.log(`    ! ${w.page} — ${w.detail}`);
	}
}
console.log(`\nseo-audit: ${defects.length} defect(s), ${warnings.length} warning(s).`);
process.exit(defects.length ? 1 : 0);
