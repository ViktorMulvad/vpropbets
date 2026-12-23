export const round2 = (x) => {
  const r = Math.round((x + Math.sign(x) * 1e-9) * 100) / 100;
  return r === 0 ? 0 : r;
};
export const fmt = (x) => String(round2(x));
export const units = (x) => `${fmt(x)}u`;
export const signed = (x) => `${round2(x) > 0 ? '+' : ''}${fmt(x)}u`;
export const ev = (odds, model) => (odds / model - 1) * 100;

export function betTitle(b, line = b.line) {
  if (b.title) return b.title;
  const one = (l, ln) => `${l.selection} ${l.side} ${ln} ${l.market}`;
  return b.legs ? b.legs.map((l) => one(l, l.line)).join(' & ') : one(b, line);
}

// `booked` is a result taken over from a sheet, and is used as it was written there.
export function profit({ result, units: u, odds, booked }) {
  if (booked != null) return booked;
  if (result === 'won') return u * (odds - 1);
  if (result === 'lost') return -u;
  return 0;
}

export function judge(side, line, actual) {
  if (actual === line) return 'void';
  return (actual > line) === (side === 'over') ? 'won' : 'lost';
}

// A staker can take another line than the published one, so the published
// verdict only carries over when it also decides the staker's line.
export function trackResult(track, bet) {
  if (track.result) return track.result;
  if (bet.result === 'pending') return 'pending';
  if (bet.legs || track.line == null || track.line === bet.line) return bet.result;
  if (bet.actual != null) return judge(bet.side, track.line, bet.actual);
  if (bet.result === 'void') return 'void';
  const easier = bet.side === 'under' ? track.line > bet.line : track.line < bet.line;
  if (bet.result === 'won' && easier) return 'won';
  if (bet.result === 'lost' && !easier) return 'lost';
  return 'pending';
}

// Profit for every unit staked on settled bets. Void bets count as staked.
const roi = (won, staked) => (staked ? (won / staked) * 100 : null);

export function summarise(rows) {
  const s = { count: rows.length, pending: 0, settled: 0, won: 0, lost: 0, staked: 0, pendingUnits: 0, voidUnits: 0, profit: 0 };
  for (const r of rows) {
    s.staked += r.units;
    s.profit += profit(r);
    if (r.result === 'pending') { s.pending++; s.pendingUnits += r.units; continue; }
    s.settled++;
    if (r.result === 'void') s.voidUnits += r.units; else s[r.result]++;
  }
  s.settledUnits = s.staked - s.pendingUnits;
  s.roi = roi(s.profit, s.settledUnits);
  s.winRate = s.won + s.lost ? (s.won / (s.won + s.lost)) * 100 : null;
  return s;
}

function tally(name, rows) {
  const s = summarise(rows);
  return { name, bets: s.count, staked: s.staked, profit: s.profit, roi: s.roi, odds: rows.reduce((x, r) => x + r.odds, 0) / rows.length, stake: s.staked / rows.length };
}
// One line per bookmaker, league and so on, largest stake first, then all of them together.
export function breakdown(rows, key) {
  const by = new Map();
  for (const r of rows) {
    const name = r[key] || 'Other';
    if (by.has(name)) by.get(name).push(r); else by.set(name, [r]);
  }
  return {
    lines: [...by].map(([name, list]) => tally(name, list)).sort((a, b) => b.staked - a.staked || a.name.localeCompare(b.name)),
    total: tally('Total', rows),
  };
}
