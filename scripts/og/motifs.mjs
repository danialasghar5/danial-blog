// Card motifs. Each one draws real, article-specific content (a lock matrix,
// a log line, a retry curve) in HTML/CSS/SVG and returns { html, css }.
// A motif positions itself with one of the ZONES and colours itself only with
// the card's accent tokens (--accent, --accent-dim, --accent-faint, --accent-2)
// and the neutrals. Ruby never appears in a motif.
//
// To add a motif: add a function here, register it in MOTIFS, use it in cards.mjs.

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const ZONES = {
	right: 'left:728px; top:136px; width:400px; height:352px;',
	left: 'left:72px; top:136px; width:420px; height:352px;',
	bottom: 'left:72px; top:366px; width:1056px; height:134px;',
	top: 'left:72px; top:132px; width:1056px; height:150px;',
};
const zone = (name, extra = '') => `.motif { ${ZONES[name]} ${extra} }`;
const svg = (w, h, body) => `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
const T = (x, y, s, { size = 15, fill = 'var(--muted)', anchor = 'start', mono = true, weight = 400 } = {}) =>
	`<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" text-anchor="${anchor}" font-weight="${weight}" font-family="${mono ? 'JetBrains Mono' : 'Bricolage Grotesque'}" style="white-space:pre">${esc(s)}</text>`;

// Lock conflict matrix (Postgres docs tables 13.2 / 13.3). conflicts: one "0101" string per row.
function conflictMatrix({ labels, conflicts, cell = 52, gap = 6, labelSize = 15, labelWidth = 190, caption, zone: z = 'right', left }) {
	const rows = labels.map((lab, r) => `<div class="cm-row"><span class="mono cm-lab">${esc(lab)}</span>${[...conflicts[r]].map((c) => `<i${c === '1' ? ' class="x"' : ''}></i>`).join('')}</div>`).join('');
	return {
		html: `<div class="cm">${caption ? `<div class="cm-cap">${esc(caption)}</div>` : ''}${rows}
<div class="cm-legend"><i class="x"></i><span>conflicts</span><i></i><span>compatible</span></div></div>`,
		css: `${zone(z, left ? `left:${left}px; width:auto;` : '')}
.cm { height: 100%; display: flex; flex-direction: column; justify-content: center; gap: ${gap}px; }
.cm-cap { color: var(--faint); font-size: 16px; font-weight: 500; margin-bottom: 8px; padding-left: ${labelWidth + 10}px; }
.cm-row { display: flex; align-items: center; gap: ${gap}px; }
.cm-lab { width: ${labelWidth}px; padding-right: 10px; text-align: right; font-size: ${labelSize}px; color: var(--muted); white-space: nowrap; }
.cm i { width: ${cell}px; height: ${cell}px; border: 1.5px solid var(--hair-strong); border-radius: 4px; }
.cm i.x { background: var(--accent); border-color: var(--accent); }
.cm-legend { display: flex; align-items: center; gap: 10px; margin-top: 14px; padding-left: ${labelWidth + 10}px; color: var(--faint); font-size: 16px; font-weight: 500; }
.cm-legend i { width: 16px; height: 16px; border-radius: 3px; }
.cm-legend span { margin-right: 14px; }`,
	};
}

// Threads against a connection pool: the first `pool` threads hold a connection,
// the rest wait until checkout_timeout and raise.
function threadPool({ threads, pool, timeout }) {
	const W = 400, H = 352, x0 = 44, cut = 292, pitch = 28, bh = 20, top = 40;
	let b = T(0, 18, `pool: ${pool}   threads: ${threads}`, { fill: 'var(--muted)', size: 16 });
	for (let i = 0; i < threads; i++) {
		const y = top + i * pitch;
		b += T(0, y + 15, `t${i + 1}`, { size: 14, fill: 'var(--faint)' });
		if (i < pool) {
			b += `<rect x="${x0}" y="${y}" width="${W - x0}" height="${bh}" rx="3" fill="var(--accent)"/>`;
			b += T(x0 + 10, y + 15, `conn ${i + 1}`, { size: 14, fill: 'var(--ground)' });
		} else {
			b += `<rect x="${x0 + 0.75}" y="${y + 0.75}" width="${cut - x0 - 1.5}" height="${bh - 1.5}" rx="3" fill="none" stroke="var(--accent-dim)" stroke-width="1.5" stroke-dasharray="5 4"/>`;
			b += T(x0 + 10, y + 15, 'waiting', { size: 14, fill: 'var(--faint)' });
		}
	}
	const y1 = top + pool * pitch - 6, y2 = top + (threads - 1) * pitch + bh + 6;
	b += `<line x1="${cut}" y1="${y1}" x2="${cut}" y2="${y2}" stroke="var(--ink)" stroke-width="2"/>`;
	b += T(cut + 10, y1 + 18, timeout, { size: 14, fill: 'var(--ink)' });
	b += T(0, H - 8, `after ${timeout}: ConnectionTimeoutError`, { size: 15, fill: 'var(--accent)' });
	return { html: svg(W, H, b), css: zone('right') };
}

// A Postgres log excerpt on a panel that bleeds off the right edge.
function logPanel({ lines, highlight = {}, left = 300 }) {
	const mark = (s) => {
		let out = esc(s);
		for (const [tok, cls] of Object.entries(highlight)) out = out.split(esc(tok)).join(`<span class="${cls}">${esc(tok)}</span>`);
		return out;
	};
	return {
		html: `<pre class="mono">${lines.map(mark).join('\n')}</pre>`,
		css: `.motif { left: ${left}px; right: -12px; top: 356px; height: 146px; background: var(--panel); border: 1px solid var(--hair-strong); border-radius: 6px; padding: 26px 0 0 32px; }
.motif pre { font-size: 16.5px; line-height: 1.72; color: var(--muted); }
.motif .a { color: var(--accent); } .motif .b { color: var(--ink); } .motif .e { color: var(--ink); } .motif .f { color: var(--faint); }`,
	};
}

// psql-style result rows; the row whose `hot` flag is set is the waiting one.
function resultTable({ columns, rows }) {
	const head = `<tr>${columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr>`;
	const body = rows.map((r) => `<tr${r.hot ? ' class="hot"' : ''}>${r.cells.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('');
	return {
		html: `<table class="mono">${head}${body}</table>`,
		css: `${zone('bottom')}
.motif { display: flex; align-items: flex-end; }
.motif table { border-collapse: collapse; font-size: 22px; }
.motif th { color: var(--faint); font-weight: 400; text-align: left; padding: 0 44px 10px 14px; border-bottom: 1px solid var(--hair-strong); }
.motif td { color: var(--muted); padding: 9px 44px 9px 14px; white-space: nowrap; }
.motif tr.hot td { color: var(--accent); background: var(--accent-faint); }`,
	};
}

// Rows of a queue table: some locked by other workers, one claimed, rest ready.
function skipLocked({ table, rows, caption }) {
	const items = rows.map((r) => `<div class="row ${r.state}"><span class="mono id">${esc(r.id)}</span><span class="st">${esc(r.label)}</span></div>`).join('');
	return {
		html: `<div class="sl"><div class="mono tbl">${esc(table)}</div>${items}<div class="mono cap">${esc(caption)}</div></div>`,
		css: `${zone('right')}
.sl { height: 100%; display: flex; flex-direction: column; justify-content: center; gap: 7px; }
.tbl { color: var(--faint); font-size: 15px; margin-bottom: 4px; }
.row { display: flex; justify-content: space-between; align-items: center; height: 34px; padding: 0 14px; border: 1.5px solid var(--hair-strong); border-radius: 4px; font-size: 16px; }
.row .id { font-size: 16px; color: var(--faint); }
.row .st { color: var(--faint); font-weight: 500; }
.row.locked { border-color: var(--accent-dim); background: var(--accent-faint); }
.row.locked .id, .row.locked .st { color: var(--muted); }
.row.claimed { border-color: var(--accent); background: var(--accent); }
.row.claimed .id, .row.claimed .st { color: var(--ground); font-weight: 600; }
.cap { color: var(--accent); font-size: 19px; margin-top: 10px; }`,
	};
}

// Sidekiq's default retry delays (count ** 4 + 15 + mean jitter), drawn to scale.
function retryBars({ retries = 25, formula, note }) {
	const W = 416, H = 372, base = 336, maxH = 268, x0 = 0;
	const delays = Array.from({ length: retries }, (_, n) => n ** 4 + 15 + 4.5 * (n + 1));
	const max = delays.at(-1), bw = 12, step = (W - bw) / (retries - 1);
	let b = T(0, 20, formula, { size: 19, fill: 'var(--accent)' });
	b += T(0, 48, note, { size: 17, fill: 'var(--muted)', mono: false, weight: 500 });
	delays.forEach((d, i) => {
		const h = Math.max(2, (d / max) * maxH);
		b += `<rect x="${(x0 + i * step).toFixed(1)}" y="${(base - h).toFixed(1)}" width="${bw}" height="${h.toFixed(1)}" rx="2" fill="var(--accent)"/>`;
	});
	b += `<line x1="0" y1="${base + 0.5}" x2="${W}" y2="${base + 0.5}" stroke="var(--hair-strong)"/>`;
	b += T(0, base + 26, 'retry 1', { size: 14, fill: 'var(--faint)' });
	b += T(W, base + 26, `retry ${retries}`, { size: 14, fill: 'var(--faint)', anchor: 'end' });
	b += T(W - bw - 10, base - maxH + 16, `${(max / 86400).toFixed(1)} days`, { size: 16, fill: 'var(--ink)', anchor: 'end' });
	return { html: svg(W, H, b), css: '.motif { left: 712px; top: 124px; }' };
}

// The same job (same jid) run twice: run 1 killed by a deploy after its side effect.
function twoRuns({ jid, effect, kill }) {
	const W = 1056, H = 134, lx = 82, y1 = 34, y2 = 92, bh = 34, end1 = 520, killX = 548, start2 = 600, fx = 230;
	const saw = (x, y) => `M${lx} ${y} H${x} l10 6 -10 6 10 6 -10 6 10 6 -10 4 H${lx} Z`;
	let b = T(0, y1 + 23, 'run 1', { size: 16, fill: 'var(--muted)' }) + T(0, y2 + 23, 'run 2', { size: 16, fill: 'var(--muted)' });
	b += `<path d="${saw(end1, y1)}" fill="var(--accent)"/>`;
	b += `<rect x="${start2}" y="${y2}" width="${W - start2}" height="${bh}" rx="3" fill="var(--accent)"/>`;
	b += T(lx + 14, y1 + 23, jid, { size: 15, fill: 'var(--ground)' }) + T(start2 + 14, y2 + 23, jid, { size: 15, fill: 'var(--ground)' });
	for (const [x, y] of [[lx + fx, y1], [start2 + fx, y2]]) {
		b += `<rect x="${x - 2}" y="${y}" width="4" height="${bh}" fill="var(--ink)"/>`;
		b += T(x + 8, y - 8, effect, { size: 14, fill: 'var(--ink)' });
	}
	b += `<line x1="${killX}" y1="4" x2="${killX}" y2="${H}" stroke="var(--faint)" stroke-width="1.5" stroke-dasharray="4 4"/>`;
	b += T(killX + 10, y1 + 23, kill, { size: 14, fill: 'var(--muted)' });
	return { html: svg(W, H, b), css: zone('bottom') };
}

// Queue latency over time per queue; cell brightness = latency on a log scale.
function latencyHeatmap({ title, queues, cols = 28 }) {
	const W = 1056, lab = 112, cw = 26, gap = 4, rh = 40, top = 34;
	const lo = Math.log(0.3), hi = Math.log(Math.max(...queues.map((q) => q.peak)));
	let b = T(0, 16, title, { size: 15, fill: 'var(--faint)' });
	queues.forEach((q, r) => {
		const y = top + r * (rh + 8);
		b += T(0, y + 26, q.name, { size: 17, fill: 'var(--muted)' });
		for (let i = 0; i < cols; i++) {
			const v = q.series(i, cols);
			const t = Math.min(1, Math.max(0, (Math.log(v) - lo) / (hi - lo)));
			b += `<rect x="${lab + i * (cw + gap)}" y="${y}" width="${cw}" height="${rh}" rx="3" fill="color-mix(in oklab, var(--accent) ${Math.round(10 + 90 * t)}%, var(--ground))"/>`;
		}
		b += T(lab + cols * (cw + gap) + 14, y + 26, q.label, { size: 18, fill: r === queues.length - 1 ? 'var(--accent)' : 'var(--muted)' });
	});
	return { html: svg(W, 140, b), css: zone('top') };
}

// Push vs poll: the same enqueues picked up at once (Redis) or on the next poll tick.
function pushPoll({ events, poll = 0.1, lanes }) {
	const W = 420, x0 = 0, x1 = 420, sx = (t) => x0 + t * (x1 - x0);
	let b = '';
	lanes.forEach((lane, i) => {
		const y = 40 + i * 168, axis = y + 70, col = i === 0 ? 'var(--accent)' : 'var(--accent-2)';
		b += T(0, y, lane.name, { size: 19, fill: 'var(--ink)', mono: false, weight: 700 }) + T(W, y, lane.note, { size: 15, fill: col, anchor: 'end' });
		if (lane.mode === 'poll') for (let t = 0; t <= 1.0001; t += poll) b += `<line x1="${sx(t)}" y1="${axis - 30}" x2="${sx(t)}" y2="${axis + 12}" stroke="var(--hair-strong)"/>`;
		b += `<line x1="${x0}" y1="${axis}" x2="${x1}" y2="${axis}" stroke="var(--faint)"/>`;
		for (const e of events) {
			const p = lane.mode === 'poll' ? Math.ceil((e + 1e-9) / poll) * poll : e + 0.006;
			b += `<line x1="${sx(e)}" y1="${axis - 22}" x2="${sx(e)}" y2="${axis + 8}" stroke="var(--ink)" stroke-width="2"/>`;
			b += `<line x1="${sx(e)}" y1="${axis - 22}" x2="${sx(p)}" y2="${axis - 22}" stroke="${col}" stroke-width="5"/>`;
			b += `<circle cx="${sx(p)}" cy="${axis - 22}" r="6" fill="${col}"/>`;
		}
	});
	b += T(0, 352, 'enqueue', { size: 14, fill: 'var(--faint)' }) + `<line x1="72" y1="340" x2="72" y2="356" stroke="var(--ink)" stroke-width="2"/>`;
	b += T(100, 352, 'wait, then pickup', { size: 14, fill: 'var(--faint)' }) + `<circle cx="268" cy="347" r="5" fill="var(--faint)"/>`;
	b += T(W, 352, '1 second', { size: 14, fill: 'var(--faint)', anchor: 'end' });
	return { html: svg(W, 360, b), css: zone('left', 'top: 132px;') };
}

// A code excerpt on a panel that bleeds off the right edge; one line is the point.
function codePanel({ lines, hot, keywords = [] }) {
	const kw = new RegExp(`\\b(${keywords.join('|')})\\b`, 'g');
	const html = lines.map((l, i) => {
		let s = esc(l);
		if (keywords.length) s = s.replace(kw, '<span class="k">$1</span>');
		if (l.trim().startsWith('#')) s = `<span class="c">${esc(l)}</span>`;
		return `<div class="ln${i === hot ? ' hot' : ''}">${s || '&nbsp;'}</div>`;
	}).join('');
	return {
		html: `<div class="mono code">${html}</div>`,
		css: `.motif { left: 712px; right: -12px; top: 136px; height: 352px; background: var(--panel); border: 1px solid var(--hair-strong); border-radius: 6px; display: flex; align-items: center; }
.code { width: 100%; font-size: 17px; line-height: 1.85; color: var(--muted); }
.ln { padding: 0 28px; white-space: pre; }
.ln .k { color: var(--faint); } .ln .c { color: var(--faint); }
.ln.hot { background: var(--accent-faint); color: var(--ink); }
.ln.hot .k { color: var(--accent); }`,
	};
}

// Two transactions on a time axis: T2 waits on T1's FOR UPDATE row lock until COMMIT.
function lockTimeline({ query, t1, t2wait, t2 }) {
	const W = 1056, lx = 70, y1 = 28, y2 = 84, bh = 38, s1 = 70, c = 560, s2 = 230, e2 = 900;
	let b = `<defs><pattern id="hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="9" height="9" fill="var(--accent-faint)"/><line x1="0" y1="0" x2="0" y2="9" stroke="var(--accent-dim)" stroke-width="3"/></pattern></defs>`;
	b += T(0, y1 + 25, 'T1', { size: 18, fill: 'var(--muted)' }) + T(0, y2 + 25, 'T2', { size: 18, fill: 'var(--muted)' });
	b += `<rect x="${s1}" y="${y1}" width="${c - s1}" height="${bh}" rx="3" fill="var(--accent)"/>` + T(s1 + 14, y1 + 25, t1, { size: 15, fill: 'var(--ground)' });
	b += `<rect x="${s2}" y="${y2}" width="${c - s2}" height="${bh}" rx="3" fill="url(#hatch)"/>` + T(s2 + 14, y2 + 25, t2wait, { size: 15, fill: 'var(--ink)' });
	b += `<rect x="${c}" y="${y2}" width="${e2 - c}" height="${bh}" rx="3" fill="var(--accent)"/>` + T(c + 14, y2 + 25, t2, { size: 15, fill: 'var(--ground)' });
	b += `<line x1="${c}" y1="${y1 - 8}" x2="${c}" y2="${y2 + bh + 8}" stroke="var(--ink)" stroke-width="2"/>` + T(c, 12, 'COMMIT', { size: 14, fill: 'var(--ink)', anchor: 'middle' });
	b += T(W, y1 + 25, query, { size: 15, fill: 'var(--faint)', anchor: 'end' });
	return { html: svg(W, 140, b), css: zone('top') };
}

// The brand mark at display scale, for the site-wide default card.
function bigMark() {
	return {
		html: `<svg viewBox="0 0 128 128" width="360" height="360" aria-hidden="true"><g fill="none" stroke-width="15" stroke-linecap="round">
<circle cx="36" cy="80" r="21" stroke="var(--hair-strong)"/><path d="M64 22 V101" stroke="var(--hair-strong)"/>
<circle cx="85.5" cy="80" r="21" stroke="var(--accent)"/><path d="M114 59 V101" stroke="var(--accent)"/></g></svg>`,
		css: '.motif { left: 782px; top: 92px; }',
	};
}

// A wait-for cycle between two backends (what the deadlock analyzer draws).
function waitCycle({ a, b: bp, lock, code }) {
	const W = 420, H = 352, cx = 210, cy = 176, R = 128, nr = 44, inset = 30, dy = 32;
	const half = R - inset, sag = R - Math.sqrt(R * R - half * half);
	const ax = cx - R, bx = cx + R;
	let s = `<defs><marker id="ah" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4" markerHeight="4" orient="auto"><path d="M1.5 1.5 L7.5 5 L1.5 8.5" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></marker></defs>`;
	s += `<path d="M${ax + inset} ${cy - dy} A ${R} ${R} 0 0 1 ${bx - inset} ${cy - dy}" fill="none" stroke="var(--accent)" stroke-width="4" marker-end="url(#ah)"/>`;
	s += `<path d="M${bx - inset} ${cy + dy} A ${R} ${R} 0 0 1 ${ax + inset} ${cy + dy}" fill="none" stroke="var(--accent)" stroke-width="4" marker-end="url(#ah)"/>`;
	for (const [x, label] of [[ax, a], [bx, bp]]) {
		s += `<circle cx="${x}" cy="${cy}" r="${nr}" fill="var(--panel)" stroke="var(--hair-strong)" stroke-width="1.5"/>`;
		s += T(x, cy + 6, label, { size: 17, fill: 'var(--ink)', anchor: 'middle' });
	}
	s += T(cx, cy - dy - sag - 18, `waits for ${lock}`, { size: 15, fill: 'var(--muted)', anchor: 'middle' });
	s += T(cx, cy + dy + sag + 32, `waits for ${lock}`, { size: 15, fill: 'var(--muted)', anchor: 'middle' });
	s += T(cx, cy + 7, code, { size: 21, fill: 'var(--accent)', anchor: 'middle' });
	return { html: svg(W, H, s), css: zone('left') };
}

// Every default Sidekiq retry placed on a log time axis, ending at the Dead set.
function retryAxis({ retries = 25, ticks }) {
	const W = 1056, x0 = 150, x1 = 1000, lo = Math.log(10), hi = Math.log(30 * 86400), ay = 70;
	const sx = (s) => x0 + ((Math.log(s) - lo) / (hi - lo)) * (x1 - x0);
	let t = 0, b = '';
	b += T(0, ay + 6, 'retries', { size: 17, fill: 'var(--muted)', mono: false, weight: 500 });
	b += `<line x1="${x0}" y1="${ay}" x2="${x1}" y2="${ay}" stroke="var(--hair-strong)" stroke-width="1.5"/>`;
	for (const [s, label] of ticks) b += `<line x1="${sx(s)}" y1="${ay + 14}" x2="${sx(s)}" y2="${ay + 22}" stroke="var(--faint)"/>` + T(sx(s), ay + 46, label, { size: 15, fill: 'var(--faint)', anchor: 'middle' });
	for (let n = 0; n < retries; n++) {
		t += n ** 4 + 15 + 4.5 * (n + 1);
		b += `<circle cx="${sx(t).toFixed(1)}" cy="${ay}" r="8" fill="var(--accent)" fill-opacity="0.9" stroke="var(--ground)" stroke-width="2"/>`;
	}
	b += `<line x1="${sx(t) + 22}" y1="${ay - 34}" x2="${sx(t) + 22}" y2="${ay + 22}" stroke="var(--ink)" stroke-width="2"/>`;
	b += T(sx(t) + 22, ay - 44, 'Dead set', { size: 15, fill: 'var(--ink)', anchor: 'middle' });
	return { html: svg(W, 130, b), css: zone('bottom') };
}

// Queue wait against utilization for a single server: W = p / (1 - p) job times.
function waitCurve({ mark = 0.8 }) {
	const W = 400, H = 352, l = 44, r = 392, top = 30, bot = 300, cap = 12;
	const sx = (p) => l + p * (r - l), sy = (w) => bot - (Math.min(w, cap) / cap) * (bot - top);
	const pts = [];
	for (let p = 0; p <= 0.925; p += 0.005) pts.push(`${sx(p).toFixed(1)},${sy(p / (1 - p)).toFixed(1)}`);
	let b = `<polygon points="${sx(0)},${bot} ${pts.join(' ')} ${sx(0.925)},${bot}" fill="var(--accent-faint)"/>`;
	b += `<polyline points="${pts.join(' ')}" fill="none" stroke="var(--accent)" stroke-width="4" stroke-linecap="round"/>`;
	b += `<line x1="${l}" y1="${bot}" x2="${r}" y2="${bot}" stroke="var(--faint)"/><line x1="${l}" y1="${top - 10}" x2="${l}" y2="${bot}" stroke="var(--faint)"/>`;
	const mx = sx(mark), my = sy(mark / (1 - mark));
	b += `<line x1="${mx}" y1="${my}" x2="${mx}" y2="${bot}" stroke="var(--ink)" stroke-dasharray="4 4"/><circle cx="${mx}" cy="${my}" r="7" fill="var(--ink)"/>`;
	b += T(mx - 14, my + 6, `${Math.round(mark * 100)}% busy`, { size: 15, fill: 'var(--ink)', anchor: 'end' });
	b += T(l, bot + 26, '0%', { size: 14, fill: 'var(--faint)', anchor: 'middle' }) + T(sx(0.5), bot + 26, '50%', { size: 14, fill: 'var(--faint)', anchor: 'middle' }) + T(r, bot + 26, '100%', { size: 14, fill: 'var(--faint)', anchor: 'end' });
	b += T(r, H - 2, 'utilization', { size: 16, fill: 'var(--muted)', anchor: 'end', mono: false, weight: 500 });
	b += T(l + 12, top - 2, 'queue wait', { size: 16, fill: 'var(--muted)', mono: false, weight: 500 });
	return { html: svg(W, H, b), css: zone('right') };
}

// A cron expression, its five fields named, and the week it fires on.
function cronWeek({ fields, names, days, on, time }) {
	const f = fields.map((v, i) => `<div class="f"><span class="mono v">${esc(v)}</span><span class="n">${esc(names[i])}</span></div>`).join('');
	const d = days.map((day, i) => `<div class="d${on[i] ? ' on' : ''}"><span class="n">${esc(day)}</span><i class="mono">${on[i] ? esc(time) : ''}</i></div>`).join('');
	return {
		html: `<div class="cron"><div class="expr">${f}</div><div class="week">${d}</div></div>`,
		css: `${zone('bottom')}
.cron { height: 100%; display: flex; justify-content: space-between; align-items: flex-end; }
.expr { display: flex; gap: 26px; }
.f { display: flex; flex-direction: column; align-items: center; gap: 6px; }
.f .v { font-size: 60px; line-height: 1; color: var(--accent); }
.f .n, .d .n { font-size: 15px; font-weight: 500; color: var(--faint); }
.week { display: flex; gap: 8px; }
.d { display: flex; flex-direction: column; align-items: center; gap: 8px; }
.d i { width: 60px; height: 60px; border: 1.5px solid var(--hair-strong); border-radius: 4px; display: flex; align-items: center; justify-content: center; font-style: normal; font-size: 14px; color: var(--ground); }
.d.on i { background: var(--accent); border-color: var(--accent); }`,
	};
}

export const MOTIFS = { conflictMatrix, threadPool, logPanel, resultTable, skipLocked, retryBars, twoRuns, latencyHeatmap, pushPoll, codePanel, lockTimeline, bigMark, waitCycle, retryAxis, waitCurve, cronWeek };
