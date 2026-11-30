// Refresh the homepage ticker's committed fallback (used when the build is
// offline) from the two official feeds. Run: npm run news:fallback
import { writeFileSync } from 'node:fs';
import { fetchNews } from '../src/lib/ruby-news.js';

const items = await fetchNews(fetch);
if (items.length < 3) {
	console.error(`news:fallback: only ${items.length} items fetched; leaving the fallback unchanged.`);
	process.exit(1);
}
const note = 'Build-time fallback for the homepage ticker (src/lib/ruby-news.js). Refresh: npm run news:fallback';
writeFileSync(new URL('../src/data/ruby-news-fallback.json', import.meta.url), `${JSON.stringify({ note, items }, null, '\t')}\n`);
console.log(`news:fallback: wrote ${items.length} items.`);
