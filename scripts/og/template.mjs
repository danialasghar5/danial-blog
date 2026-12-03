// The card shell: ground, brand lockup, title zone, footer, and the motif slot.
// Layout names place the title and the motif; each motif styles its own insides.
import { MOTIFS, esc } from './motifs.mjs';

export const PALETTES = {
	// Postgres
	emerald: '#3DDBA4',
	cyan: '#52D3E8',
	// Queues: Sidekiq, Solid Queue
	amber: '#F4B54E',
	coral: '#FF8669',
	// AI workers
	violet: '#AE98FF',
	// Time and scheduling
	lime: '#C3E26A',
	// Brand-only (og-default): the night ruby of the mark (DESIGN.md ruby-night)
	ruby: '#F04A72',
};

// Title zone per layout: [left, top, width, height, vertical alignment, max font px]
const LAYOUTS = {
	split: { box: [72, 136, 600, 352], align: 'center', max: 70 },
	'split-wide': { box: [72, 136, 680, 352], align: 'center', max: 70 },
	mirror: { box: [540, 136, 588, 352], align: 'center', max: 70 },
	band: { box: [72, 128, 1056, 206], align: 'flex-start', max: 70 },
	'band-top': { box: [72, 300, 1056, 196], align: 'flex-end', max: 70 },
	type: { box: [72, 140, 940, 350], align: 'center', max: 84 },
};

// The "da" grid ligature (same geometry as public/favicon.svg): d in night ink, a in ruby-night.
const MARK = `<svg class="mark" viewBox="0 0 128 128" aria-hidden="true">
<path fill="#EDEDF0" fill-rule="evenodd" d="M56 8h16v112H36A20 20 0 0 1 16 100V68a20 20 0 0 1 20-20h20zM32 64v40h24V64z"/>
<path fill="${PALETTES.ruby}" d="M72 48h20a20 20 0 0 1 20 20v52H72v-16h24V64H72z"/></svg>`;

export function renderCard(card, fonts) {
	const layout = LAYOUTS[card.layout];
	if (!layout) throw new Error(`${card.slug}: unknown layout "${card.layout}"`);
	const motif = MOTIFS[card.motif];
	if (!motif) throw new Error(`${card.slug}: unknown motif "${card.motif}"`);
	const accent = PALETTES[card.accent] ?? card.accent;
	const accent2 = card.accent2 ? (PALETTES[card.accent2] ?? card.accent2) : accent;
	const m = motif(card.data ?? {}, card);
	const [l, t, w, h] = layout.box;
	// Hyphenated words never split across lines; "::" may break (ActiveRecord::...).
	const title = card.title.split('\n').map((line) => esc(line).replace(/\S*\w-\w\S*/g, '<span class="nw">$&</span>')).join('<br>').replace(/::/g, '::<wbr>');

	return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<style>
@font-face { font-family: "Bricolage Grotesque"; src: url("${fonts.display}") format("woff2"); font-weight: 400 800; }
@font-face { font-family: "JetBrains Mono"; src: url("${fonts.mono}") format("woff2"); font-weight: 400; }
:root {
	--ground: #0F0F12; --panel: #15151A; --ink: #EDEDF0; --muted: #B0B0BA; --faint: #8F8F9A;
	--hair: #26262D; --hair-strong: #383841;
	--accent: ${accent}; --accent-2: ${accent2};
	--accent-dim: color-mix(in oklab, var(--accent) 38%, var(--ground));
	--accent-faint: color-mix(in oklab, var(--accent) 14%, var(--ground));
	--accent-2-dim: color-mix(in oklab, var(--accent-2) 38%, var(--ground));
	--display: "Bricolage Grotesque", sans-serif; --mono: "JetBrains Mono", monospace;
}
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body { width: 1200px; height: 630px; overflow: hidden; background: var(--ground); }
body { position: relative; color: var(--ink); font-family: var(--display); -webkit-font-smoothing: antialiased; }
.brand { position: absolute; left: 72px; top: 54px; display: flex; align-items: center; gap: 12px; }
.mark { width: 44px; height: 44px; margin-left: -5px; }
.brand span { font-weight: 800; font-size: 27px; letter-spacing: -0.03em; }
.title { position: absolute; left: ${l}px; top: ${t}px; width: ${w}px; height: ${h}px; display: flex; flex-direction: column; justify-content: ${layout.align}; }
.title .nw { white-space: nowrap; }
.title h1 { font-weight: 800; letter-spacing: -0.032em; line-height: 1.04; text-wrap: balance; overflow-wrap: normal; }
.foot { position: absolute; left: 72px; right: 72px; bottom: 50px; display: flex; justify-content: space-between; align-items: baseline;
	padding-top: 22px; border-top: 1px solid var(--hair-strong); font-size: 23px; letter-spacing: -0.01em; }
.foot::before { content: ""; position: absolute; left: 0; top: -2px; width: 96px; height: 3px; background: var(--accent); }
.foot .topic { color: var(--muted); font-weight: 500; }
.foot .url { color: var(--ink); font-weight: 600; }
.motif { position: absolute; }
.mono { font-family: var(--mono); font-variant-ligatures: none; }
.fallback-warning { position: absolute; inset: 0; background: #f0f; color: #000; font: 700 60px sans-serif; display: flex; align-items: center; justify-content: center; }
${m.css ?? ''}
</style></head>
<body class="layout-${card.layout}">
<div class="brand">${MARK}<span>Danial Asghar</span></div>
<div class="title"><h1 id="t">${title}</h1></div>
<div class="motif motif-${card.motif}">${m.html}</div>
<div class="foot"><span class="topic">${esc(card.topic)}</span><span class="url">danialasghar.com</span></div>
<script>
document.fonts.load('800 40px "Bricolage Grotesque"').then(() => document.fonts.load('400 20px "JetBrains Mono"')).then(() => document.fonts.ready).then(() => {
	const ok = document.fonts.check('800 40px "Bricolage Grotesque"') && document.fonts.check('400 20px "JetBrains Mono"');
	if (!ok) { document.body.insertAdjacentHTML('beforeend', '<div class="fallback-warning">FONT FALLBACK</div>'); return; }
	const h = document.getElementById('t'), box = h.parentElement;
	let size = ${card.titleMax ?? layout.max};
	const fits = () => h.offsetHeight <= box.clientHeight + 1 && h.scrollWidth <= h.clientWidth + 1;
	h.style.fontSize = size + 'px';
	while (!fits() && size > 40) h.style.fontSize = --size + 'px';
	document.body.dataset.ready = '1';
});
</script>
</body></html>`;
}
