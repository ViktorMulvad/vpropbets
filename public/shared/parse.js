// Reads the fixed bet format:
//
//   Frosinone - Lecce
//   Thu 29 Oct, 18:30
//
//   Frosinone under 12.5 Fouls @ 1.95 (1.25u)
//   Betano · Model odds: 1.55 · Min odds: 1.78
//   Tracked                                        (optional)
//
// Anything that does not fit is reported with its line number, never guessed at.
import { DAYS, MONTHS, parts, toUtc } from './time.js';

const NUM = '(\\d+(?:[.,]\\d+)?)';
const DATE = new RegExp(`^(${DAYS.join('|')})[a-z]*\\s+(\\d{1,2})\\s+(${MONTHS.join('|')})[a-z]*(?:\\s+(\\d{4}))?,?\\s+(\\d{1,2}):(\\d{2})$`, 'i');
const BET = new RegExp(`^(.+?)\\s*@\\s*${NUM}\\s*\\(${NUM}\\s*u\\)$`, 'i');
const LEG = new RegExp(`^(.+?)\\s+(over|under)\\s+${NUM}\\s+(.+)$`, 'i');
const DETAIL = new RegExp(`^(.+?)\\s*[·•|]\\s*(?:Bet builder\\s*[·•|]\\s*)?Model odds:\\s*${NUM}\\s*[·•|]\\s*Min odds:\\s*${NUM}$`, 'i');
const MATCH = /^(.+?)\s+[-–—]\s+(.+)$/;
const n = (s) => Number(String(s).replace(',', '.'));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const DAY = 864e5;

export function readLegs(text) {
  // Split on " & ", but keep an "&" that belongs to a team name.
  const legs = [];
  let held = '';
  for (const piece of text.split(' & ')) {
    held = held ? `${held} & ${piece}` : piece;
    const m = LEG.exec(held);
    if (m) {
      legs.push({ selection: m[1].trim(), side: m[2].toLowerCase(), line: n(m[3]), market: cap(m[4].trim()) });
      held = '';
    }
  }
  return held || !legs.length ? null : legs;
}

// The format has no year. The weekday decides it: of last, this and next year,
// take the closest date that falls on the weekday that was written. A date more
// than half a year off is a mistyped weekday. Older matches can be written with
// the year: Wed 29 Oct 2025, 20:45.
function resolveKickoff(m, now, tz) {
  const weekday = DAYS.findIndex((d) => d.toLowerCase() === m[1].slice(0, 3).toLowerCase());
  const day = +m[2], month = MONTHS.findIndex((x) => x.toLowerCase() === m[3].slice(0, 3).toLowerCase()) + 1;
  const hour = +m[5], minute = +m[6];
  if (hour > 23 || minute > 59) return { error: 'That time does not exist.' };
  const year = parts(now, tz).y;
  const dates = (m[4] ? [+m[4]] : [year - 1, year, year + 1])
    .map((y) => ({ y, date: new Date(Date.UTC(y, month - 1, day)) }))
    .filter(({ date }) => date.getUTCMonth() === month - 1)
    .map(({ y, date }) => ({ y, weekday: date.getUTCDay(), at: toUtc(y, month, day, hour, minute, tz) }))
    .sort((a, b) => Math.abs(a.at - now) - Math.abs(b.at - now));
  if (!dates.length) return { error: 'That date does not exist.' };
  const hit = dates.find((d) => d.weekday === weekday && (m[4] || Math.abs(d.at - now) < 200 * DAY));
  if (hit) return { kickoff: hit.at };
  return { error: `${day} ${MONTHS[month - 1]} ${dates[0].y} is a ${DAYS[dates[0].weekday]}, not a ${DAYS[weekday]}.` };
}

export function parseBets(text, { now = Date.now(), tz = 'Europe/Copenhagen' } = {}) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n')
    .map((t, i) => ({ no: i + 1, text: t.replace(/[\u00a0\u2009\u202f]/g, ' ').replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim() }))
    .filter((l) => l.text);
  const matches = [], errors = [];
  const fail = (line, message) => errors.push({ line: line.no, text: line.text, message });
  let match = null, bet = null;
  let skip = false; // a bet line was already reported, so its details line is not reported too
  const failBet = (line, message) => { fail(line, message); skip = true; if (match) match.bad = true; };

  const closeBet = () => {
    if (bet && bet.modelOdds == null && !bet.broken) fail(bet.src, 'The "Bookmaker · Model odds · Min odds" line is missing under this bet.');
    bet = null;
  };
  const closeMatch = () => {
    closeBet();
    if (match && !match.bets.length && !match.bad) fail(match.src, 'No bets found under this match.');
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], next = lines[i + 1];
    let m;
    if ((m = BET.exec(line.text))) {
      closeBet();
      skip = false;
      const legs = readLegs(m[1]);
      if (!legs) { failBet(line, 'Expected "Team over/under line market" before the @.'); continue; }
      const odds = n(m[2]), units = n(m[3]);
      if (!match) { failBet(line, 'This bet has no match above it.'); continue; }
      if (!(odds > 1)) { failBet(line, 'Odds must be above 1.'); continue; }
      if (!(units > 0)) { failBet(line, 'The stake must be above 0u.'); continue; }
      const single = legs.length === 1;
      bet = {
        ...(single ? legs[0] : { selection: null, side: null, line: null, market: 'Bet builder', legs }),
        odds, units, bookmaker: null, modelOdds: null, minOdds: null, tracked: false, warnings: [], src: line,
      };
      for (const leg of legs) {
        if (![match.home, match.away, 'Total'].some((t) => t.toLowerCase() === leg.selection.toLowerCase())) {
          bet.warnings.push(`"${leg.selection}" is not one of the two teams.`);
        }
      }
      match.bets.push(bet);
    } else if ((m = DETAIL.exec(line.text))) {
      if (skip) continue;
      if (!bet || bet.modelOdds != null) { fail(line, 'This line has no bet directly above it.'); continue; }
      Object.assign(bet, { bookmaker: m[1].trim(), modelOdds: n(m[2]), minOdds: n(m[3]) });
      if (!(bet.modelOdds > 1)) fail(line, 'Model odds must be above 1.');
      if (bet.odds < bet.minOdds) bet.warnings.push(`Published at ${bet.odds}, below its min odds of ${bet.minOdds}.`);
    } else if (/^tracked$/i.test(line.text)) {
      if (bet) bet.tracked = true; else if (!skip) fail(line, '"Tracked" has no bet above it.');
    } else if (next && DATE.test(next.text) && (m = MATCH.exec(line.text))) {
      closeMatch();
      skip = false;
      match = { home: m[1].trim(), away: m[2].trim(), kickoff: null, bets: [], src: line };
      const { kickoff, error } = resolveKickoff(DATE.exec(next.text), now, tz);
      i++;
      matches.push(match);
      if (error) { fail(next, error); match.bad = true; } else match.kickoff = kickoff;
    } else if (DATE.test(line.text)) {
      fail(line, 'Expected "Home - Away" on the line above the date.');
    } else if (line.text.includes('@')) {
      closeBet();
      failBet(line, 'Expected "Team over/under line market @ odds (units)", like "… @ 1.95 (1.25u)".');
    } else if (bet && bet.modelOdds == null && !bet.broken) {
      bet.broken = true;
      fail(line, 'Expected "Bookmaker · Model odds: 1.55 · Min odds: 1.78" under the bet.');
    } else {
      fail(line, MATCH.test(line.text) ? 'Expected the date on the next line, like "Thu 29 Oct, 18:30".' : 'This line does not fit the bet format.');
    }
  }
  closeMatch();
  if (!lines.length) errors.push({ line: 0, text: '', message: 'Paste your bets first.' });

  for (const mt of matches) {
    if (mt.kickoff != null && Math.abs(mt.kickoff - now) > 120 * DAY) {
      mt.warning = 'This date is more than four months away. Check the day and weekday.';
    }
    delete mt.src; delete mt.bad;
    for (const b of mt.bets) { b.lineNo = b.src.no; delete b.src; delete b.broken; }
  }
  return { matches, errors: errors.sort((a, b) => a.line - b.line) };
}
