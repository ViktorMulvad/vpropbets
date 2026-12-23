// The Performance and Breakdown panels, shared by My bets and Spread.
import { h, paint, $, icon } from './ui.js';
import { signed, units, fmt, summarise, breakdown, profit, round2 } from '/shared/stats.js';
import { fmtShortDay, fmtMonth, fmtDay, parts } from '/shared/time.js';

const cents = (x) => round2(x).toFixed(2);
const percent = (x) => (x == null ? '–' : `${x > 0 ? '+' : ''}${cents(x)}%`);
const tone = (x) => (round2(x) > 0 ? 'good' : round2(x) < 0 ? 'bad' : '');

export function verdict(row) {
  if (row.result === 'pending') return h`<span class="mark muted">Pending</span>`;
  if (row.result === 'void') return h`<span class="mark muted">Void 0u</span>`;
  const won = row.result === 'won';
  return h`<span class="mark ${won ? 'good' : 'bad'}">${won ? icon.tick : icon.cross}${won ? 'Won' : 'Lost'} ${signed(profit(row))}</span>`;
}

const PERIODS = [['', 'All time'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last 12 months']];
const yearOf = (row, tz) => (row.date ? row.date.slice(0, 4) : String(parts(row.kickoff, tz).y));
// Whole years are added once the bets span more than one.
export function periods(rows, tz) {
  const years = [...new Set(rows.map((r) => yearOf(r, tz)))].sort().reverse();
  return years.length > 1 ? [...PERIODS, ...years.map((y) => [`y${y}`, y])] : PERIODS;
}
export const inPeriod = (row, period, now, tz) => !period || (period[0] === 'y' ? yearOf(row, tz) === period.slice(1) : row.kickoff > now - period * 864e5);

export function performance(rows, noun) {
  const s = summarise(rows);
  const held = [s.pendingUnits && `${units(s.pendingUnits)} pending`, s.voidUnits && `${units(s.voidUnits)} void`].filter(Boolean).join(', ');
  return h`<section class="score"><div><div class="hero ${s.profit < 0 ? 'bad' : ''}">${signed(s.profit)}</div><p>Net profit across ${s.settled} settled bet${s.settled === 1 ? '' : 's'}</p></div>
      <dl class="figs">
        <div><dt>${noun}</dt><dd><b>${s.count}</b><small>${s.pending} pending</small></dd></div>
        <div><dt>Staked</dt><dd><b>${units(s.staked)}</b><small>${held || 'nothing pending'}</small></dd></div>
        <div><dt>ROI</dt><dd><b>${percent(s.roi)}</b><small>on ${units(s.settledUnits)} settled</small></dd></div>
        <div><dt>Win rate</dt><dd><b>${s.winRate == null ? '–' : `${Math.round(s.winRate)}%`}</b><small>${s.won} of ${s.won + s.lost}</small></dd></div>
      </dl></section>
    <section class="panel"><header><h2>Cumulative profit</h2></header><div class="body"><div class="chart" tabindex="0" role="img" aria-label="Cumulative profit over ${s.settled} settled bets, ending at ${signed(s.profit)}. Use the arrow keys to read single points."></div></div></section>`;
}

export function breakdowns(rows, groups) {
  const line = (g, tag) => h`<tr><td>${g.name}</td><td>${g.bets}</td><td>${fmt(g.staked)}</td><td${tag ? '' : h` class="${tone(g.profit)}"`}>${signed(g.profit).slice(0, -1)}</td><td>${g.roi == null ? '–' : `${cents(g.roi)}%`}</td><td class="more-room">${cents(g.odds)}</td><td class="more-room">${cents(g.stake)}</td></tr>`;
  return h`<section class="panel"><header><h2>Breakdown</h2><p>Stakes and profit in units.</p></header><div class="body cols">${groups.map(([key, title]) => {
    const { lines, total } = breakdown(rows, key);
    return h`<div><h3>By ${title}</h3><table class="nums"><thead><tr><th>${title[0].toUpperCase() + title.slice(1)}</th><th>Bets</th><th>Staked</th><th>Profit</th><th>ROI</th><th class="more-room">Avg. odds</th><th class="more-room">Avg. stake</th></tr></thead><tbody>${lines.map((g) => line(g))}</tbody>${lines.length > 1 && h`<tfoot>${line(total, true)}</tfoot>`}</table></div>`;
  })}</div></section>`;
}

const two = (n) => String(n).padStart(2, '0');
function points(rows, tz) {
  const settled = rows.filter((r) => r.result !== 'pending').sort((a, b) => a.kickoff - b.kickoff);
  let total = 0;
  const single = settled.map((r) => {
    const p = profit(r);
    total += p;
    return { at: r.kickoff, date: r.date, gain: p, total, label: `${r.home} - ${r.away}` };
  });
  if (single.length <= 600) return single;
  const days = new Map(); // too many bets to point at one by one: one point per day
  for (const p of single) {
    const d = !p.date && parts(p.at, tz), key = p.date || `${d.y}-${two(d.m)}-${two(d.d)}`, had = days.get(key);
    days.set(key, { at: p.at, gain: (had?.gain || 0) + p.gain, total: p.total, label: fmtDay(p.at, tz) });
  }
  return [...days.values()];
}

function ticks(min, max) {
  const raw = (max - min || 1) / 4, pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((x) => x * pow).find((x) => x >= raw);
  const out = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + 1e-9; v += step) out.push(round2(v));
  return out;
}

// Draws into .chart and keeps it sized. Returns a function that stops watching.
export function drawChart(root, rows, tz) {
  const box = $('.chart', root);
  const data = points(rows, tz);
  if (!data.length) { paint(box, h`<div class="empty tight"><p>The line starts when the first bet is settled.</p></div>`); box.removeAttribute('tabindex'); return () => {}; }
  const all = [{ total: 0 }, ...data];
  const lo = Math.min(...all.map((p) => p.total)), hi = Math.max(...all.map((p) => p.total));
  const marks = ticks(lo, hi);
  let W = 0, H = 0, x, y, at = -1, long = false;
  const bottom = 26, topPad = 14;

  function draw() {
    W = box.clientWidth; H = box.clientHeight;
    if (!W) return;
    const left = Math.max(...marks.map((m) => signed(m).length)) * 7.5 + 10, right = W - 8;
    x = (i) => left + (i / (all.length - 1)) * (right - left);
    y = (v) => topPad + (1 - (v - lo) / (hi - lo || 1)) * (H - topPad - bottom - 6);
    const path = all.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.total).toFixed(1)}`).join('');
    const base = y(Math.max(lo, Math.min(hi, 0))).toFixed(1);
    const n = Math.min(4, data.length, Math.max(2, Math.floor((right - left) / 90)));
    const dates = n === 1 ? [data.length] : Array.from({ length: n }, (_, i) => 1 + Math.round((i * (data.length - 1)) / (n - 1)));
    long = all.at(-1).at - all[1].at > 300 * 864e5; // more than a season needs the year
    const texts = dates.map((i) => (long ? fmtMonth : fmtShortDay)(all[i].at, tz));
    paint(box, h`<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">
      ${marks.map((m) => h`<line class="${m === 0 ? 'zero' : 'grid'}" x1="${left}" x2="${right}" y1="${y(m).toFixed(1)}" y2="${y(m).toFixed(1)}"/><text x="${left - 8}" y="${(y(m) + 4).toFixed(1)}" text-anchor="end">${signed(m)}</text>`)}
      <path class="fill" d="${path}L${x(all.length - 1).toFixed(1)} ${base}L${x(0).toFixed(1)} ${base}Z"/><path class="line" d="${path}"/>
      ${dates.map((i, k) => (texts[k] !== texts[k - 1]) && h`<text x="${x(i).toFixed(1)}" y="${H - 4}" text-anchor="${n > 1 && k === 0 ? 'start' : k === n - 1 ? 'end' : 'middle'}">${texts[k]}</text>`)}
      <line class="hair" y1="${topPad}" y2="${H - bottom}" visibility="hidden"/><circle class="end" r="5" cx="${x(all.length - 1).toFixed(1)}" cy="${y(all.at(-1).total).toFixed(1)}"/>
    </svg><div class="tip" hidden></div>`);
    if (at > 0) point(at);
  }
  function point(i) {
    at = i;
    const show = i > 0, p = all[show ? i : all.length - 1], cx = x(show ? i : all.length - 1);
    const hair = $('.hair', box), dot = $('.end', box), tip = $('.tip', box);
    hair.setAttribute('visibility', show ? 'visible' : 'hidden');
    hair.setAttribute('x1', cx); hair.setAttribute('x2', cx);
    dot.setAttribute('cx', cx); dot.setAttribute('cy', y(p.total));
    tip.hidden = !show;
    if (!show) return;
    paint(tip, h`<b>${p.label}</b>${p.label === fmtDay(p.at, tz) ? '' : `${long ? fmtDay(p.at, tz) : fmtShortDay(p.at, tz)} · `}${signed(p.gain)} · total ${signed(p.total)}`);
    const w = tip.offsetWidth, toLeft = cx - w - 10 > 0;
    tip.style.left = `${toLeft ? cx - w - 10 : Math.min(cx + 10, W - w)}px`;
    tip.style.top = `${Math.max(0, Math.min(y(p.total) - 56, H - 80))}px`;
  }
  const fromEvent = (e) => {
    const px = e.clientX - box.getBoundingClientRect().left;
    point(Math.max(1, Math.min(all.length - 1, Math.round(((px - x(0)) / (x(all.length - 1) - x(0))) * (all.length - 1)))));
  };
  box.onpointermove = fromEvent;
  box.onpointerdown = fromEvent;
  box.onpointerleave = () => point(-1);
  box.onblur = () => point(-1);
  box.onkeydown = (e) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!move) return;
    e.preventDefault();
    point(Math.max(1, Math.min(all.length - 1, at > 0 ? at + move : all.length - 1)));
  };
  const watch = new ResizeObserver(() => { if (box.clientWidth !== W) draw(); });
  watch.observe(box);
  draw();
  return () => watch.disconnect();
}
