// Render the 1200x630 share cards (public/og/*.png, public/og/tools/*.png,
// public/og-default.png) from cards.mjs.
//
//   npm run og                  render every card
//   npm run og -- <slug> [...]  render only these (e.g. rails-deadlock-activerecord,
//                               tools/cron-expression-explainer, default)
//   npm run og -- --list        list the slugs
//   npm run og -- --keep        also keep the HTML in a temp dir for debugging
//
// Needs: (1) local Google Chrome (set CHROME=/path/to/chrome elsewhere than macOS),
// and (2) a prior `npx astro build`, because the cards use the self-hosted
// Bricolage Grotesque and JetBrains Mono woff2 files Astro writes to dist/.
// No fonts are downloaded and no npm dependency is added; sharp (already a
// dependency) checks the size and recompresses the PNG.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { cards } from './cards.mjs';
import { renderCard } from './template.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const args = process.argv.slice(2);
const keep = args.includes('--keep');
const wanted = args.filter((a) => !a.startsWith('--'));

if (args.includes('--list')) {
	for (const c of cards) console.log(`${c.slug.padEnd(56)} public/${c.out}`);
	process.exit(0);
}

// Find the self-hosted font files from the @font-face rules in the build output.
function findFonts() {
	const dist = join(root, 'dist');
	const sources = [join(dist, 'index.html'), ...(existsSync(join(dist, '_astro')) ? readdirSync(join(dist, '_astro')).filter((f) => f.endsWith('.css')).map((f) => join(dist, '_astro', f)) : [])];
	const css = sources.filter(existsSync).map((f) => readFileSync(f, 'utf8')).join('\n');
	const pick = (family) => {
		const re = new RegExp(`font-family:\\s*"${family}-[0-9a-f]+";\\s*src:\\s*url\\("([^"]+\\.woff2)"\\)`);
		const m = css.match(re);
		const file = m && join(dist, m[1]);
		if (!file || !existsSync(file)) throw new Error(`No self-hosted ${family} woff2 in dist/. Run \`npx astro build\` first.`);
		return pathToFileURL(file).href;
	};
	return { display: pick('Bricolage Grotesque'), mono: pick('JetBrains Mono') };
}

if (!existsSync(CHROME)) throw new Error(`Chrome not found at ${CHROME}. Set CHROME=/path/to/chrome.`);
const unknown = wanted.filter((w) => !cards.some((c) => c.slug === w));
if (unknown.length) throw new Error(`Unknown slug(s): ${unknown.join(', ')}. Try --list.`);

const fonts = findFonts();
const work = mkdtempSync(join(tmpdir(), 'og-'));
const profile = join(work, 'profile');
const todo = wanted.length ? cards.filter((c) => wanted.includes(c.slug)) : cards;

for (const card of todo) {
	const name = card.slug.replace(/\//g, '__');
	const html = join(work, `${name}.html`);
	const shot = join(work, `${name}.png`);
	writeFileSync(html, renderCard(card, fonts));
	try {
		execFileSync(CHROME, [
			'--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
			'--window-size=1200,630', '--allow-file-access-from-files', '--virtual-time-budget=4000',
			`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
			`--screenshot=${shot}`, pathToFileURL(html).href,
		], { stdio: 'ignore' });
	} catch (error) {
		// Chrome 158 can exit non-zero after writing the screenshot ("Teardown watchdog
		// expired"). Keep the file it wrote; the size check below still validates it.
		if (!existsSync(shot)) throw error;
	}

	const out = join(root, 'public', card.out);
	mkdirSync(dirname(out), { recursive: true });
	const img = sharp(shot);
	const { width, height } = await img.metadata();
	if (width !== 1200 || height !== 630) throw new Error(`${card.slug}: rendered ${width}x${height}, expected 1200x630`);
	let png = await img.png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
	if (png.length > 250_000) png = await sharp(shot).png({ palette: true, quality: 95, colours: 256, compressionLevel: 9 }).toBuffer();
	writeFileSync(out, png);
	console.log(`${(png.length / 1024).toFixed(0).padStart(4)} KB  public/${card.out}`);
}

if (keep) console.log(`HTML kept in ${work}`);
else rmSync(work, { recursive: true, force: true });
