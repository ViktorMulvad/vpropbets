import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fmtKickoff, toUtc, parts, toLocalInput, fromLocalInput } from '../public_html/shared/time.js';
import { readHistory, openHistory } from '../public_html/shared/history.js';
import { betTitle, round2, units, signed, summarise, breakdown } from '../public_html/shared/stats.js';
import { EXAMPLE, NOW } from './example.js';
import { php, SHEET } from './php.js';

const TZ = 'Europe/Copenhagen';
const parse = (t, now = NOW) => php('parseBets', t, now, TZ);
const guessLeague = (...a) => php('guessLeague', ...a), trackResult = (...a) => php('trackResult', { result: null, ...a[0] }, a[1]), judge = (...a) => php('judge', ...a);

test('the example format is read and written back word for word', () => {
  const { matches, errors } = parse(EXAMPLE);
  assert.deepEqual(errors, []);
  assert.equal(matches.length, 4);
  const again = matches.map((m) => `${m.home} - ${m.away}\n${fmtKickoff(m.kickoff, TZ)}\n\n${m.bets.map((b) => `${betTitle(b)} @ ${b.odds} (${units(b.units)})\n${b.bookmaker} · Model odds: ${b.modelOdds} · Min odds: ${b.minOdds}${b.tracked ? '\nTracked' : ''}\n`).join('\n')}`).join('\n');
  assert.equal(again, EXAMPLE);
  assert.equal(matches.flatMap((m) => m.bets).every((b) => b.warnings.length === 0), true);
});

test('Windows line ends, odd spaces and decimal commas are fine', () => {
  const { errors, matches } = parse(EXAMPLE.replace(/\n/g, '\r\n').replace(/ · /g, '\u00a0•  ').replace('1.95', '1,95'));
  assert.deepEqual(errors, []);
  assert.equal(matches[0].bets[0].odds, 1.95);
});

test('the year comes from the weekday, also around new year', () => {
  const at = (line, now) => parse(`A - B\n${line}\n\nA under 1.5 Cards @ 2 (1u)\nX · Model odds: 1.5 · Min odds: 1.7`, now).matches[0].kickoff;
  assert.equal(at('Sat 2 Jan, 15:00', Date.UTC(2026, 11, 30)), Date.UTC(2027, 0, 2, 14));
  assert.equal(at('Mon 21 Dec, 21:00', Date.UTC(2027, 0, 3)), Date.UTC(2026, 11, 21, 20));
  assert.equal(at('Thu 29 Oct, 18:30', Date.UTC(2026, 11, 23)), Date.UTC(2026, 9, 29, 17, 30));
});

test('kickoffs are right on both sides of a clock change', () => {
  assert.equal(toUtc(2026, 10, 24, 18, 30, TZ), Date.UTC(2026, 9, 24, 16, 30));
  assert.equal(toUtc(2026, 10, 25, 18, 30, TZ), Date.UTC(2026, 9, 25, 17, 30));
  assert.equal(toUtc(2026, 3, 29, 14, 0, TZ), Date.UTC(2026, 2, 29, 12, 0));
  const ms = toUtc(2026, 10, 29, 0, 5, TZ);
  assert.equal(parts(ms, TZ).h, 0);
  assert.equal(fromLocalInput(toLocalInput(ms, TZ), TZ), ms);
});

test('bet builders and team names with & are read', () => {
  const t = (bet) => parse(`Brighton & Hove Albion - Real Betis\nThu 29 Oct, 18:30\n\n${bet}\nBet365 · Model odds: 2.5 · Min odds: 2.9`);
  const two = t('Brighton & Hove Albion over 15.5 Shots & Real Betis under 11.5 Shots on target @ 3.4 (1u)');
  assert.deepEqual(two.errors, []);
  assert.equal(two.matches[0].bets[0].market, 'Bet builder');
  assert.equal(betTitle(two.matches[0].bets[0]), 'Brighton & Hove Albion over 15.5 Shots & Real Betis under 11.5 Shots on target');
  assert.equal(t('Total under 23.5 Goal kicks @ 1.88 (1u)').matches[0].bets[0].market, 'Goal kicks');
});

test('anything outside the format is reported by line', () => {
  const lines = (t) => parse(t).errors.map((e) => e.line);
  assert.deepEqual(lines('Frosinone - Lecce\nFri 29 Oct, 18:30\n\nFrosinone under 12.5 Fouls @ 1.95 (1.25u)\nBetano · Model odds: 1.55 · Min odds: 1.78'), [2]);
  assert.equal(parse(EXAMPLE.replace('Thu 29 Oct, 18:30', 'Fri 29 Oct, 18:30')).errors[0].message, '29 Oct 2026 is a Thu, not a Fri.');
  assert.equal(parse(EXAMPLE.replace('Thu 29 Oct, 18:30', 'Wed 29 Oct, 18:30')).errors[0].message, '29 Oct 2026 is a Thu, not a Wed.');
  assert.equal(parse(EXAMPLE.replace('Thu 29 Oct, 18:30', 'Wed 29 Oct 2025, 18:30')).errors.length, 0);
  assert.deepEqual(lines(EXAMPLE.replace('Min odds: 1.61', 'Min: 1.61')), [34]);
  assert.deepEqual(lines(EXAMPLE.replace('Betano · Model odds: 1.55 · Min odds: 1.78', '')), [4]);
  assert.deepEqual(lines(EXAMPLE.replace('(1.25u)', '')), [4]);
  assert.deepEqual(lines(`${EXAMPLE}\nhello there`), [36]);
  assert.deepEqual(lines('Frosinone under 12.5 Fouls @ 1.95 (1.25u)'), [1]);
  assert.deepEqual(lines(''), [0]);
  assert.match(parse(EXAMPLE.replace('Frosinone under', 'Roma under')).matches[0].bets[0].warnings[0], /Roma/);
  assert.match(parse(EXAMPLE.replace('@ 1.95', '@ 1.70')).matches[0].bets[0].warnings[0], /below its min odds/);
});

test('leagues are guessed from both teams, and corrections win', () => {
  assert.equal(guessLeague('Frosinone', 'Lecce'), 'Serie A');
  assert.equal(guessLeague('Le Havre', 'PSG'), 'Ligue 1');
  assert.equal(guessLeague('Real Madrid', 'Bayern Munich'), '');
  assert.equal(guessLeague('Nobody', 'Nowhere'), '');
  assert.equal(guessLeague('constructor', '__proto__'), '');
  assert.equal(guessLeague('Køln', 'Mönchengladbach'), 'Bundesliga');
  assert.equal(guessLeague('Lecce', 'Bari', { lecce: 'Serie B', bari: 'Serie B' }), 'Serie B');
});

test('profit, ROI and win rate', () => {
  const rows = [
    { result: 'won', odds: 1.82, units: 1.25, league: 'A' }, { result: 'lost', odds: 2, units: 1, league: 'B' },
    { result: 'void', odds: 2, units: 3, league: 'A' }, { result: 'pending', odds: 2, units: 2, league: '' },
  ];
  const s = summarise(rows);
  assert.equal(signed(1.25 * 0.82), '+1.03u');
  assert.equal(signed(s.profit), '+0.03u');
  assert.deepEqual([s.count, s.settled, s.pending, s.won, s.lost, s.staked, s.settledUnits, s.winRate], [4, 3, 1, 1, 1, 7.25, 5.25, 50]);
  assert.deepEqual(breakdown(rows, 'league').lines.map((g) => [g.name, g.bets, g.staked]), [['A', 2, 4.25], ['Other', 1, 2], ['B', 1, 1]]);
  assert.equal(signed(-0.001), '0u');
  assert.equal(summarise([]).roi, null);
});

test('a staker on another line gets their own verdict, or none when it is unclear', () => {
  const bet = { side: 'under', line: 10.5, result: 'lost', actual: null };
  assert.equal(trackResult({ line: 10.5 }, bet), 'lost');
  assert.equal(trackResult({ line: 9.5 }, bet), 'lost');
  assert.equal(trackResult({ line: 11.5 }, bet), 'pending');
  assert.equal(trackResult({ line: 11.5 }, { ...bet, actual: 11 }), 'won');
  assert.equal(trackResult({ line: 11 }, { ...bet, actual: 11 }), 'void');
  assert.equal(trackResult({ line: 11.5, result: 'lost' }, { ...bet, actual: 11 }), 'lost');
  assert.equal(trackResult({ line: 11.5 }, { ...bet, result: 'won' }), 'won');
  assert.equal(judge('over', 9.5, 10), 'won');
});

test('the earlier results give the totals the sheet shows, with every bet counted once', () => {
  const csv = readFileSync(SHEET, 'utf8').replace(/^<\?php.*\n/, '');
  const { rows, errors, notes } = readHistory(csv);
  assert.deepEqual(php('readHistory', csv), { rows, errors, notes }, 'the server and the browser read the same');
  assert.deepEqual(errors, []);
  assert.deepEqual([rows.length, notes.twice.length, notes.odd.length], [24215, 100, 21]);
  assert.deepEqual(notes.comma, [10541, 16541, 16877]);
  const tally = (list) => {
    const { lines, total } = breakdown(openHistory({ source: 'Sheet', rows: list }, 'Europe/Copenhagen'), 'bookmaker');
    return Object.fromEntries([...lines, total].map((g) => [g.name, [round2(g.profit), g.staked, round2(g.roi).toFixed(2), g.bets, round2(g.odds).toFixed(2), round2(g.stake).toFixed(2)]]));
  };
  assert.deepEqual(tally(rows), {
    Bet365: [682.07, 6535, '10.44', 5297, '1.82', '1.23'], Kambi: [1075.58, 9974.75, '10.78', 7571, '1.80', '1.32'],
    NordicBet: [1217.89, 8570.75, '14.21', 6076, '1.84', '1.41'], Betano: [1175.95, 7529.75, '15.62', 5271, '1.85', '1.43'],
    Total: [4151.49, 32610.25, '12.73', 24215, '1.82', '1.35'],
  });
  // Put the repeated rows back and it is the sheet's own Total Stats, which only leaves
  // out three cells typed with a comma: 1,75 staked and 0,63 and 1,05 won.
  const lines = csv.trim().split('\n'), again = notes.twice.map((n) => lines[n - 1]);
  const all = tally([...rows, ...readHistory([lines[0], ...again].join('\n')).rows]);
  assert.deepEqual(all.Bet365, [692.83, 6565, '10.55', 5323, '1.82', '1.23']);
  assert.deepEqual(all.Total, [round2(4186.78 + 0.63 + 1.05), 32752.75 + 1.75, '12.79', 24315, '1.82', '1.35']);
});

const DANISH = 'Match;League;Date;Bet;Odds;Stake;Bookmaker;Result\n"Lens - ""Lyon""";Ligue 1;2026-02-20;Lens over 9,5 Shots;1,9;1;Betano;0,9\nA - B;L;2026-02-21;A over 1.5 Cards;2;1;Betano;\n';

test('a sheet that does not fit is explained by row', () => {
  const head = 'Match,League,Date,Bet,Odds,Stake,Bookmaker,Result\n';
  assert.match(readHistory('Match,Date\n').errors[0].message, /Missing: League, Bet/);
  const bad = readHistory(`${head}Lens - Lyon,Ligue 1,2026-02-30,Lens over 9.5 Shots,1.9,1,Betano,0.9\nLens,Ligue 1,2026-02-20,Lens over 9.5 Shots,1.9,1,Betano,0.9\nLens - Lyon,Ligue 1,2026-02-20,Lens over 9.5 Shots,x,1,Betano,0.9`);
  assert.deepEqual(bad.errors.map((e) => e.row), [2, 3, 4]);
  const danish = readHistory(DANISH);
  assert.deepEqual(php('readHistory', DANISH), danish);
  assert.deepEqual([danish.rows, danish.notes.open], [[['Lens - "Lyon"', 'Ligue 1', '2026-02-20', 'Lens over 9,5 Shots', 1.9, 1, 'Betano', 0.9]], [3]]);
  const [one] = openHistory({ source: 'S', rows: danish.rows }, 'Europe/Copenhagen');
  assert.deepEqual([one.home, one.away, one.line, one.market, one.result, betTitle(one)], ['Lens', '"Lyon"', 9.5, 'Shots', 'won', 'Lens over 9.5 Shots']);
});
