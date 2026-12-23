// Earlier results from a spreadsheet, saved as CSV. They are kept apart from the bets
// published here. Columns: Match, League, Date, Bet, Odds, Stake, Bookmaker, Result,
// where Result is the profit in units. That number is used as it stands, so the totals
// follow the sheet even where a result was typed by hand.
import { toUtc } from './time.js';

export const COLUMNS = ['Match', 'League', 'Date', 'Bet', 'Odds', 'Stake', 'Bookmaker', 'Result'];

const LEG = /^(.+?)\s+(over|under)\s+(\d+(?:[.,]\d+)?)\s+(.+)$/i;
function readLegs(text) {
  // Split on " & ", but keep an "&" that belongs to a team name.
  const legs = [];
  let held = '';
  for (const piece of text.split(' & ')) {
    held = held ? `${held} & ${piece}` : piece;
    const m = LEG.exec(held);
    if (m) {
      legs.push({ selection: m[1].trim(), side: m[2].toLowerCase(), line: Number(m[3].replace(',', '.')), market: m[4].trim().replace(/^./, (c) => c.toUpperCase()) });
      held = '';
    }
  }
  return held || !legs.length ? null : legs;
}

function readCsv(text) {
  const s = String(text).replace(/^\ufeff/, ''), head = s.split('\n', 1)[0];
  const cut = ['\t', ';', ','].map((c) => [c, head.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === cut) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const number = (s) => (/^[+-]?\d+(?:[.,]\d+)?$/.test(s) ? Number(s.replace(',', '.')) : NaN);
const realDate = (s) => /^\d{4}-\d\d-\d\d$/.test(s) && new Date(`${s}T00:00:00Z`).toJSON()?.slice(0, 10) === s;
const splitMatch = (s) => /^(.+?)(?:\s+[-–—]\s*|\s*[-–—]\s+)(.+)$/.exec(s);

// Row numbers are the ones shown in the sheet, with the headings in row 1.
export function readHistory(text) {
  const [head = [], ...lines] = readCsv(text), names = head.map((x) => x.trim().toLowerCase());
  const at = COLUMNS.map((c) => names.indexOf(c.toLowerCase()));
  const missing = COLUMNS.filter((_, i) => at[i] < 0);
  const rows = [], errors = [], notes = { comma: [], odd: [], twice: [], open: [] }, seen = new Set();
  if (missing.length) return { rows, notes, errors: [{ row: 1, message: `The first row must hold the headings ${COLUMNS.join(', ')}. Missing: ${missing.join(', ')}.` }] };
  lines.forEach((cells, i) => {
    const row = i + 2, v = at.map((k) => (cells[k] ?? '').replace(/\s+/g, ' ').trim());
    if (!v.some(Boolean)) return;
    const [match, league, date, bet, o, s, bookmaker, r] = v;
    if (!r) { notes.open.push(row); return; }
    const odds = number(o), stake = number(s), result = number(r);
    const wrong = !splitMatch(match) ? `Match should look like "Lens - Lyon", not "${match}".`
      : !realDate(date) ? `Date should look like 2026-06-01, not "${date}".`
      : !bet ? 'The bet is missing.' : !bookmaker ? 'The bookmaker is missing.'
      : !(odds > 1) ? `Odds "${o}" is not a number above 1.`
      : !(stake > 0) ? `Stake "${s}" is not a number above 0.`
      : Number.isNaN(result) ? `Result "${r}" is not a number.` : '';
    if (wrong) { errors.push({ row, message: wrong }); return; }
    // The same match, date, bet, price, stake, bookmaker and result again is the same bet, pasted twice.
    const key = JSON.stringify([match, date, bet, odds, stake, bookmaker, result]);
    if (seen.has(key)) { notes.twice.push(row); return; }
    seen.add(key);
    if ([o, s, r].some((x) => x.includes(','))) notes.comma.push(row);
    if (result !== 0 && Math.abs(result + stake) > 1e-9 && Math.abs(result - stake * (odds - 1)) > 0.0051) notes.odd.push(row);
    rows.push([match, league, date, bet, odds, stake, bookmaker, result]);
  });
  if (!rows.length && !errors.length) errors.push({ row: 2, message: 'There are no bets with a result in this file.' });
  return { rows, errors, notes };
}

// Rows as bets, newest first, in the shape the statistics and lists use.
export function openHistory({ source, rows }, tz) {
  const days = new Map(), spelling = new Map();
  const kickoff = (date) => { // the sheet has no time of day, so noon stands in for it
    if (!days.has(date)) days.set(date, toUtc(...date.split('-').map(Number), 12, 0, tz));
    return days.get(date);
  };
  const same = (word) => { const k = word.toLowerCase(); if (!spelling.has(k)) spelling.set(k, word); return spelling.get(k); };
  return rows.map(([match, league, date, bet, odds, units, bookmaker, booked]) => {
    const [, home, away] = splitMatch(match), legs = readLegs(bet);
    return {
      source, home, away, league, date, kickoff: kickoff(date), odds, units, bookmaker, booked,
      result: booked > 0 ? 'won' : booked < 0 ? 'lost' : 'void',
      ...(!legs ? { title: bet, market: 'Other' } : legs.length > 1 ? { legs, market: 'Bet builder' } : { ...legs[0], market: same(legs[0].market) }),
    };
  }).reverse().sort((a, b) => b.kickoff - a.kickoff);
}
