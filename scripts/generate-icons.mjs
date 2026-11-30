// Regenerate every raster favicon/app icon from the "da" mark in public/favicon.svg
// (the single source of truth — edit the SVG, then run: npm run icons).
//
// Raster icons get a solid white tile behind the mark: a transparent icon with a
// near-black "d" disappears on dark browser tabs and on Google's dark results
// page. The SVG itself stays transparent and adapts via prefers-color-scheme.
//
// Google Search wants a favicon that is a multiple of 48px (48, 96, 192…), so
// 48/96/192/512 PNGs are produced alongside the classic 16/32/180 sizes.
import sharp from 'sharp';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const pub = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

// Pull the mark (everything inside the root <svg>) out of favicon.svg. The
// rasteriser ignores the dark-mode media query, so the light colours render.
const source = readFileSync(join(pub, 'favicon.svg'), 'utf8');
const inner = source.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');

/** White tile + mark scaled to `scale` of the canvas, centred. rx = corner radius (0 = full bleed). */
const tile = (rx, scale) => {
	const offset = (128 * (1 - scale)) / 2;
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
		<rect width="128" height="128" rx="${rx}" fill="#FFFFFF"/>
		<g transform="translate(${offset} ${offset}) scale(${scale})">${inner}</g>
	</svg>`;
};

const rounded = tile(28, 0.8); // browser tabs, search results, manifest
const fullBleed = tile(0, 0.74); // Apple rounds the corners itself

const png = (svg, size) => sharp(Buffer.from(svg), { density: 384 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();

// ICO holding PNG-compressed entries (supported by every current browser).
function ico(entries) {
	const header = Buffer.alloc(6);
	header.writeUInt16LE(0, 0);
	header.writeUInt16LE(1, 2);
	header.writeUInt16LE(entries.length, 4);
	let offset = 6 + 16 * entries.length;
	const dir = entries.map(({ size, buf }) => {
		const e = Buffer.alloc(16);
		e.writeUInt8(size >= 256 ? 0 : size, 0);
		e.writeUInt8(size >= 256 ? 0 : size, 1);
		e.writeUInt16LE(1, 4);
		e.writeUInt16LE(32, 6);
		e.writeUInt32LE(buf.length, 8);
		e.writeUInt32LE(offset, 12);
		offset += buf.length;
		return e;
	});
	return Buffer.concat([header, ...dir, ...entries.map((x) => x.buf)]);
}

const out = {
	'favicon-16x16.png': await png(rounded, 16),
	'favicon-32x32.png': await png(rounded, 32),
	'favicon-48x48.png': await png(rounded, 48),
	'favicon-96x96.png': await png(rounded, 96),
	'icon-192.png': await png(rounded, 192),
	'icon-512.png': await png(rounded, 512),
	'apple-touch-icon.png': await png(fullBleed, 180),
};
for (const [name, buf] of Object.entries(out)) writeFileSync(join(pub, name), buf);
writeFileSync(
	join(pub, 'favicon.ico'),
	ico([16, 32, 48].map((size) => ({ size, buf: out[`favicon-${size}x${size}.png`] }))),
);
console.log(`icons: wrote ${Object.keys(out).length + 1} files to public/`);
