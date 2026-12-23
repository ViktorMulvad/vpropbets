// Every rule of the app lives here, with no knowledge of HTTP or of the database.
// `store` keeps documents, `auth` hashes passwords and makes tokens.
import { parseBets } from '../public/shared/parse.js';
import { guessLeague, teamKey, CUPS, LEAGUES } from '../public/shared/leagues.js';
import { readHistory } from '../public/shared/history.js';
import { validZone } from '../public/shared/time.js';
import { betTitle, judge, trackResult, units as fmtUnits } from '../public/shared/stats.js';

const HOUR = 36e5, DAY = 24 * HOUR;
const SESSION_DAYS = 60; // without a visit; every visit in the last half renews it
const RESULTS = ['pending', 'won', 'lost', 'void'];

export const DEFAULT_SETTINGS = {
  siteName: 'vpropbets',
  tagline: "Betting picks for our stakers. Sign in to see today's feed and your tracked bets.",
  contact: '',
  timeZone: 'Europe/Copenhagen',
  recommendedEv: 15,
  signup: 'approval', // approval | closed
  telegramLink: '',
  tools: [],
  faq: [
    { q: 'When are the picks published?', a: 'Usually once a day. The feed shows the exact time after the word Updated. A pick leaves the feed when its match kicks off.' },
    { q: 'What is the difference between Published picks and All markets?', a: 'Published picks are the bets we stake ourselves and settle in the Spread. All markets lists other prices with an edge. They are there if you want them, but we do not stake them and they do not count in our record.' },
    { q: 'What is a unit?', a: 'Your own standard stake. Keep it to 1% of your betting bankroll or less. A pick at 1.25u means 1.25 times that amount.' },
    { q: 'What are model odds and min odds?', a: 'Model odds are what we think the fair price is. Min odds is the lowest price worth taking. If your bookmaker offers less than that, skip the bet or stake less.' },
    { q: 'What is EV?', a: 'How far the price sits above the model odds, in percent. A bigger gap is a better bet. You can set your own minimum under Account.' },
    { q: 'What does tracking do?', a: 'It saves the bet to My bets with the bookmaker, odds, line and stake you actually got. When we settle the pick, your bet is settled too. You can also set a result yourself, and yours is the one that counts.' },
    { q: 'My bookmaker is not listed. What do I do?', a: 'Take the bet at your own bookmaker if the price is at or above min odds. When you track it, choose Other bookmaker and type the name.' },
    { q: 'Why did a bet disappear?', a: 'Bets leave the feed at kickoff. Now and then a pick is corrected or removed before that. Anything you tracked stays on My bets.' },
  ],
};

class Refused extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const refuse = (status, message) => { throw new Refused(status, message); };

const text = (v, max, label, { required = true } = {}) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (required && !s) refuse(400, `${label} is missing.`);
  if (s.length > max) refuse(400, `${label} is too long (${max} characters at most).`);
  return s;
};
const number = (v, label, { min = 0, max = 1e6, above = false } = {}) => {
  const x = typeof v === 'string' ? Number(v.trim().replace(',', '.') || NaN) : v;
  if (typeof x !== 'number' || !Number.isFinite(x) || x < min || x > max || (above && x === min)) {
    refuse(400, `${label} must be a number ${above ? 'above' : 'of at least'} ${min}.`);
  }
  return x;
};
const email = (v) => {
  const s = text(v, 200, 'Email').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) refuse(400, 'That email address does not look right.');
  return s;
};
const password = (v) => {
  if (typeof v !== 'string' || v.length < 8) refuse(400, 'Use a password of at least 8 characters.');
  if (v.length > 200) refuse(400, 'That password is too long.');
  return v;
};
const link = (v, label, required = false) => {
  const s = text(v, 500, label, { required });
  if (s && !/^https:\/\/[^\s]+$/i.test(s)) refuse(400, `${label} must start with https://`);
  return s;
};
const names = (v) => (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string').map((x) => x.slice(0, 80)).slice(0, 100);
const optional = (v, label) => (v === '' || v == null ? null : number(v, label));

export function createApi({ store, auth, now = Date.now, setupCode = null, notify = () => {} }) {
  const id = () => auth.token(9);
  const settings = () => ({ ...DEFAULT_SETTINGS, ...(store.get('meta', 'settings') || {}) });
  const learned = () => store.get('meta', 'teams')?.leagues || {};
  const users = () => store.list('users');
  const byEmail = (e) => users().find((u) => u.email === e);
  const hasAdmin = () => users().some((u) => u.role === 'admin');
  const defaults = () => ({ bookmakers: [], leagues: [], markets: [], minEv: settings().recommendedEv, minOdds: null, maxOdds: null, minUnits: 0 });

  const publicUser = (u) => u && ({
    id: u.id, name: u.name, email: u.email, role: u.role, status: u.status, filters: { ...defaults(), ...u.filters },
  });
  const publicSettings = (u) => {
    const s = settings();
    const open = { siteName: s.siteName, tagline: s.tagline, contact: s.contact, signup: s.signup, timeZone: s.timeZone };
    return u && u.status === 'active'
      ? { ...open, recommendedEv: s.recommendedEv, telegramLink: s.telegramLink, tools: s.tools, faq: s.faq }
      : open;
  };
  const publicBet = (b) => ({
    id: b.id, board: b.board, home: b.home, away: b.away, kickoff: b.kickoff, league: b.league,
    selection: b.selection, side: b.side, line: b.line, market: b.market, legs: b.legs,
    odds: b.odds, units: b.units, bookmaker: b.bookmaker, modelOdds: b.modelOdds, minOdds: b.minOdds, result: b.result,
  });

  // ---- sign-in -------------------------------------------------------------
  const fails = new Map();
  function throttle(key, max) {
    const f = fails.get(key);
    if (f && f.until > now() && f.count >= max) refuse(429, 'Too many attempts. Wait 15 minutes and try again.');
  }
  function failed(key) {
    const f = fails.get(key);
    if (f && f.until > now()) f.count++; else fails.set(key, { count: 1, until: now() + 15 * 6e4 });
    if (fails.size > 5000) for (const [k, v] of fails) if (v.until <= now()) fails.delete(k);
  }

  function startSession(user) {
    const token = auth.token(32);
    for (const s of store.list('sessions')) if (s.expires < now()) store.del('sessions', s.id);
    store.put('sessions', { id: auth.digest(token), userId: user.id, expires: now() + SESSION_DAYS * DAY });
    return { token, maxAge: 400 * 86400 };
  }
  function endSessions(userId, exceptId = null) {
    for (const s of store.list('sessions')) if (s.userId === userId && s.id !== exceptId) store.del('sessions', s.id);
  }
  function userFor(token) {
    if (!token) return { user: null, sessionId: null };
    const s = store.get('sessions', auth.digest(token));
    if (!s || s.expires < now()) return { user: null, sessionId: null };
    const user = store.get('users', s.userId);
    if (!user || user.status === 'blocked') return { user: null, sessionId: null };
    if (s.expires - now() < (SESSION_DAYS / 2) * DAY) store.put('sessions', { ...s, expires: now() + SESSION_DAYS * DAY });
    return { user, sessionId: s.id };
  }
  function passwordLink(user) {
    for (const r of store.list('resets')) if (r.userId === user.id || r.expires < now()) store.del('resets', r.id);
    const token = auth.token(24);
    store.put('resets', { id: auth.digest(token), userId: user.id, expires: now() + 7 * DAY });
    return `/set-password?token=${token}`;
  }
  const session = (user) => ({
    user: publicUser(user), settings: publicSettings(user), setupNeeded: !hasAdmin(), now: now(),
    unseen: user?.status === 'active' ? store.list('events').filter((e) => e.at > (user.seenAt || 0)).length : 0,
  });

  // ---- bets ----------------------------------------------------------------
  const visible = (board) => store.list('bets').filter((b) => !b.removed && b.board === board);
  const sameBet = (a, b) => a.board === b.board && teamKey(a.home) === teamKey(b.home) && teamKey(a.away) === teamKey(b.away)
    && Math.abs(a.kickoff - b.kickoff) < 36 * HOUR && teamKey(a.bookmaker) === teamKey(b.bookmaker)
    && betTitle(a).toLowerCase() === betTitle(b).toLowerCase();

  function preview(body) {
    const s = settings();
    const board = body.board === 'markets' ? 'markets' : 'picks';
    const raw = typeof body.text === 'string' ? body.text : '';
    if (raw.length > 200000) refuse(400, 'That is too much text for one go. Split it up.');
    const parsed = parseBets(raw, { now: now(), tz: s.timeZone });
    const existing = store.list('bets').filter((b) => !b.removed);
    const seen = [];
    parsed.matches.forEach((m, i) => {
      m.league = names([body.leagues?.[i]])[0]?.trim() ?? guessLeague(m.home, m.away, learned());
      m.started = m.kickoff != null && m.kickoff <= now();
      for (const b of m.bets) {
        const full = { ...b, home: m.home, away: m.away, kickoff: m.kickoff, board };
        if (b.bookmaker == null || m.kickoff == null) continue;
        b.duplicate = existing.some((x) => sameBet(x, full)) ? 'published' : seen.some((x) => sameBet(x, full)) ? 'repeated' : null;
        seen.push(full);
      }
    });
    return { ...parsed, board };
  }

  function saveBet(patch, bet) {
    store.put('bets', { ...bet, ...patch, updatedAt: now() });
  }
  function touchBoard(board) {
    const m = store.get('meta', 'boards') || { id: 'boards' };
    store.put('meta', { ...m, [board]: now() });
  }
  function event(type, message) {
    store.put('events', { id: id(), type, message, at: now() });
    const all = store.list('events').sort((a, b) => b.at - a.at);
    for (const e of all.slice(50)) store.del('events', e.id);
  }

  function trackRow(t) {
    const b = store.get('bets', t.betId);
    return {
      ...publicBet(b), id: t.id, betId: b.id, bookmaker: t.bookmaker, odds: t.odds, line: t.line, units: t.units,
      published: { bookmaker: b.bookmaker, odds: b.odds, line: b.line, units: b.units },
      source: b.board === 'picks' ? 'Published picks' : 'Own picks',
      override: t.result, result: trackResult(t, b),
    };
  }
  function trackFields(body, bet) {
    const line = bet.legs ? null : number(body.line ?? bet.line, 'Line', { max: 1000 });
    return {
      bookmaker: text(body.bookmaker, 40, 'Bookmaker'),
      odds: number(body.odds, 'Odds', { min: 1, max: 1000, above: true }),
      units: number(body.units, 'Stake', { min: 0, max: 1000, above: true }),
      line,
    };
  }

  // ---- routes --------------------------------------------------------------
  // access: 'open' anyone, 'member' signed in and approved, 'admin'
  const routes = [];
  const on = (access, method, pattern, run) => routes.push({
    access, method, run,
    match: new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[\\w-]+)')}$`),
  });

  on('open', 'GET', '/api/session', ({ user }) => session(user));

  on('open', 'POST', '/api/setup', async ({ body, ip }) => {
    if (hasAdmin()) refuse(409, 'This site already has an admin. Log in instead.');
    throttle(`setup:${ip}`, 10);
    if (setupCode && body.code?.trim?.() !== setupCode) { failed(`setup:${ip}`); refuse(403, 'That setup code is not right. It is printed in the server log.'); }
    const u = {
      id: id(), name: text(body.name, 80, 'Name'), email: email(body.email), hash: await auth.hash(password(body.password)),
      role: 'admin', status: 'active', createdAt: now(), seenAt: now(),
    };
    const siteName = text(body.siteName, 40, 'Site name');
    if (hasAdmin()) refuse(409, 'This site already has an admin. Log in instead.');
    store.put('users', u);
    store.put('meta', { ...(store.get('meta', 'settings') || {}), id: 'settings', siteName });
    return { ...session(u), $session: startSession(u) };
  });

  on('open', 'POST', '/api/signup', async ({ body, ip }) => {
    if (!hasAdmin()) refuse(409, 'The site is not set up yet.');
    if (settings().signup === 'closed') refuse(403, 'Sign up is closed. Ask for an invite.');
    throttle(`signup:${ip}`, 10);
    failed(`signup:${ip}`);
    const u = {
      id: id(), name: text(body.name, 80, 'Name'), email: email(body.email), hash: await auth.hash(password(body.password)),
      role: 'staker', status: 'pending', createdAt: now(), seenAt: now(),
    };
    if (byEmail(u.email)) refuse(409, 'There is already an account with that email. Log in instead.');
    store.put('users', u);
    return { ...session(u), $session: startSession(u) };
  });

  on('open', 'POST', '/api/login', async ({ body, ip }) => {
    const mail = email(body.email), key = `login:${ip}:${mail}`;
    throttle(key, 10); throttle(`login:${ip}`, 60);
    const u = byEmail(mail);
    const ok = await auth.verify(String(body.password ?? ''), u?.hash);
    if (!ok) { failed(key); failed(`login:${ip}`); refuse(401, 'Wrong email or password.'); }
    if (u.status === 'blocked') refuse(403, 'This account no longer has access.');
    fails.delete(key);
    return { ...session(u), $session: startSession(u) };
  });

  on('open', 'POST', '/api/logout', ({ sessionId }) => {
    if (sessionId) store.del('sessions', sessionId);
    return { ok: true, $session: null };
  });

  on('open', 'POST', '/api/forgot', ({ body, ip }) => {
    throttle(`forgot:${ip}`, 10);
    failed(`forgot:${ip}`);
    const u = byEmail(email(body.email));
    if (u) store.put('users', { ...u, resetAskedAt: now() });
    return { ok: true }; // same answer whether or not the account exists
  });

  on('open', 'POST', '/api/set-password', async ({ body }) => {
    const r = store.get('resets', auth.digest(String(body.token ?? '')));
    const u = r && r.expires > now() && store.get('users', r.userId);
    if (!u || u.status === 'blocked') refuse(400, 'This link has expired or was already used. Ask for a new one.');
    const hash = await auth.hash(password(body.password));
    if (!store.get('resets', r.id)) refuse(400, 'This link was already used. Ask for a new one.');
    store.del('resets', r.id);
    endSessions(u.id);
    const saved = { ...store.get('users', u.id), hash, resetAskedAt: null };
    store.put('users', saved);
    return { ...session(saved), $session: startSession(saved) };
  });

  on('member', 'GET', '/api/feed', ({ user }) => {
    const mine = new Map(store.list('tracks').filter((t) => t.userId === user.id).map((t) => [t.betId, t]));
    const live = store.list('bets').filter((b) => !b.removed && b.kickoff > now())
      .sort((a, b) => a.kickoff - b.kickoff || a.home.localeCompare(b.home) || a.order - b.order);
    const all = store.list('bets').filter((b) => !b.removed);
    const distinct = (key) => [...new Set(all.map((b) => b[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    return {
      bets: live.map((b) => {
        const t = mine.get(b.id);
        return { ...publicBet(b), track: t ? { id: t.id, bookmaker: t.bookmaker, odds: t.odds, line: t.line, units: t.units } : null };
      }),
      updated: store.get('meta', 'boards') || {},
      options: { bookmakers: distinct('bookmaker'), leagues: distinct('league'), markets: distinct('market') },
      now: now(),
    };
  });

  // Results from before the site, in one document of their own. An empty source means they
  // are the site's own picks; otherwise the Spread says where they come from.
  const history = () => { const x = store.get('history', 'history'); return x?.rows.length ? x : null; };
  const historyInfo = () => { const x = history(); return x && { source: x.source, version: x.version, count: x.rows.length }; };
  function importHistory(source, csv) {
    const { rows, errors, notes } = readHistory(csv);
    if (errors.length) refuse(400, `Row ${errors[0].row}: ${errors[0].message}${errors.length > 1 ? ` ${errors.length - 1} more row${errors.length > 2 ? 's' : ''} cannot be read.` : ''}`);
    store.put('history', { id: 'history', source: text(source, 60, 'Name', { required: false }), version: id(), rows, notes });
    return historyInfo();
  }
  on('member', 'GET', '/api/history', ({ user }) => {
    const x = history();
    return { source: x?.source ?? '', rows: x?.rows ?? [], ...(user.role === 'admin' && { notes: x?.notes ?? null }) };
  });
  on('admin', 'POST', '/api/admin/history', ({ body }) => importHistory(body.source, typeof body.csv === 'string' ? body.csv : ''));
  on('admin', 'PATCH', '/api/admin/history', ({ body }) => {
    const x = history() || refuse(404, 'There are no earlier results.');
    store.put('history', { ...x, source: text(body.source, 60, 'Name', { required: false }) });
    return historyInfo();
  });
  // An empty document stays behind, so the file in history/ is not read in again.
  on('admin', 'DELETE', '/api/admin/history', () => { store.put('history', { id: 'history', source: '', version: id(), rows: [], notes: null }); return {}; });

  on('member', 'GET', '/api/spread', () => ({
    history: historyInfo(),
    bets: visible('picks').sort((a, b) => b.kickoff - a.kickoff || b.publishedAt - a.publishedAt || a.order - b.order).map(publicBet),
  }));

  on('member', 'GET', '/api/tracks', ({ user }) => ({
    bets: store.list('tracks').filter((t) => t.userId === user.id).map(trackRow)
      .sort((a, b) => b.kickoff - a.kickoff || a.home.localeCompare(b.home)),
  }));

  on('member', 'POST', '/api/tracks', ({ user, body }) => {
    const bet = store.get('bets', String(body.betId));
    if (!bet || bet.removed) refuse(404, 'That bet is no longer on the feed.');
    if (bet.kickoff <= now()) refuse(409, 'That match has kicked off, so the bet can no longer be tracked.');
    if (store.list('tracks').some((t) => t.userId === user.id && t.betId === bet.id)) refuse(409, 'You already track this bet.');
    const t = { id: id(), userId: user.id, betId: bet.id, ...trackFields(body, bet), result: null, createdAt: now() };
    store.put('tracks', t);
    return trackRow(t);
  });

  const myTrack = (user, trackId) => {
    const t = store.get('tracks', trackId);
    return t && t.userId === user.id ? t : refuse(404, 'That tracked bet no longer exists.');
  };
  on('member', 'PATCH', '/api/tracks/:id', ({ user, body, params }) => {
    const t = myTrack(user, params.id), bet = store.get('bets', t.betId);
    const next = { ...t };
    if ('result' in body) {
      if (body.result !== null && !RESULTS.includes(body.result)) refuse(400, 'Unknown result.');
      next.result = body.result === 'pending' ? null : body.result;
    }
    if ('odds' in body) Object.assign(next, trackFields(body, bet));
    store.put('tracks', next);
    return trackRow(next);
  });
  on('member', 'DELETE', '/api/tracks/:id', ({ user, params }) => {
    store.del('tracks', myTrack(user, params.id).id);
    return { ok: true };
  });

  on('member', 'GET', '/api/events', ({ user }) => {
    const seenAt = user.seenAt || 0;
    store.put('users', { ...user, seenAt: now() });
    return { events: store.list('events').sort((a, b) => b.at - a.at).slice(0, 12).map((e) => ({ ...e, fresh: e.at > seenAt })) };
  });

  on('member', 'POST', '/api/feedback', ({ user, body }) => {
    store.put('feedback', { id: id(), userId: user.id, name: user.name, email: user.email, message: text(body.message, 4000, 'Your feedback'), at: now(), done: false });
    return { ok: true };
  });

  on('member', 'PATCH', '/api/me/filters', ({ user, body }) => {
    const filters = {
      bookmakers: names(body.bookmakers), leagues: names(body.leagues), markets: names(body.markets),
      minEv: optional(body.minEv, 'Minimum EV') ?? 0,
      minOdds: optional(body.minOdds, 'Lowest odds'), maxOdds: optional(body.maxOdds, 'Highest odds'),
      minUnits: optional(body.minUnits, 'Minimum units') ?? 0,
    };
    const saved = { ...user, filters };
    store.put('users', saved);
    return session(saved);
  });

  on('open', 'POST', '/api/me/password', async ({ user, sessionId, body, ip }) => {
    if (!user) refuse(401, 'Log in first.');
    throttle(`pw:${ip}:${user.id}`, 10);
    if (!(await auth.verify(String(body.current ?? ''), user.hash))) { failed(`pw:${ip}:${user.id}`); refuse(403, 'Your current password is not right.'); }
    const hash = await auth.hash(password(body.password));
    store.put('users', { ...store.get('users', user.id), hash });
    endSessions(user.id, sessionId);
    return { ok: true };
  });

  // ---- admin ---------------------------------------------------------------
  const counts = () => {
    const bets = store.list('bets').filter((b) => !b.removed);
    return {
      live: bets.filter((b) => b.kickoff > now()).length,
      toSettle: bets.filter((b) => b.result === 'pending' && b.kickoff <= now()).length,
      waiting: users().filter((u) => u.status === 'pending' || (u.resetAskedAt && u.status === 'active')).length,
      feedback: store.list('feedback').filter((f) => !f.done).length,
    };
  };
  on('admin', 'GET', '/api/admin/counts', counts);
  on('admin', 'POST', '/api/admin/preview', ({ body }) => ({ ...preview(body), leagueNames: leagueNames() }));

  const leagueNames = () => [...new Set([...LEAGUES, ...Object.values(learned()), ...store.list('bets').map((b) => b.league)])].filter(Boolean);

  on('admin', 'POST', '/api/admin/publish', ({ user, body }) => {
    const p = preview(body);
    if (p.errors.length) refuse(400, `Line ${p.errors[0].line}: ${p.errors[0].message}`);
    const added = [], remember = { ...learned() };
    const order = store.list('bets').length;
    for (const m of p.matches) {
      const bets = m.bets.filter((b) => !b.duplicate);
      if (m.league && !CUPS.includes(m.league)) {
        for (const t of [m.home, m.away]) if (guessLeague(t, t, remember) !== m.league) remember[teamKey(t)] = m.league;
      }
      for (const b of bets) {
        const bet = {
          id: id(), board: p.board, home: m.home, away: m.away, kickoff: m.kickoff, league: m.league,
          selection: b.selection, side: b.side, line: b.line, market: b.market, legs: b.legs,
          odds: b.odds, units: b.units, bookmaker: b.bookmaker, modelOdds: b.modelOdds, minOdds: b.minOdds,
          result: 'pending', actual: null, order: order + added.length, publishedAt: now(),
        };
        store.put('bets', bet);
        added.push(bet);
        if (b.tracked) {
          store.put('tracks', { id: id(), userId: user.id, betId: bet.id, bookmaker: b.bookmaker, odds: b.odds, line: b.line, units: b.units, result: null, createdAt: now() });
        }
      }
    }
    if (!added.length) refuse(409, 'All of these bets are already published.');
    store.put('meta', { id: 'teams', leagues: remember });
    touchBoard(p.board);
    const upcoming = added.filter((b) => b.kickoff > now());
    if (upcoming.length) {
      const what = p.board === 'picks' ? 'pick' : 'market';
      const total = fmtUnits(upcoming.reduce((s, b) => s + b.units, 0));
      const message = `${upcoming.length} new ${what}${upcoming.length === 1 ? '' : 's'} published${p.board === 'picks' ? `, ${total} in total` : ''}`;
      event('publish', message);
      if (p.board === 'picks') notify(message);
    }
    return { added: added.length, upcoming: upcoming.length, skipped: p.matches.flatMap((m) => m.bets).length - added.length };
  });

  on('admin', 'GET', '/api/admin/bets', () => {
    const followers = new Map();
    for (const t of store.list('tracks')) followers.set(t.betId, (followers.get(t.betId) || 0) + 1);
    return {
      bets: store.list('bets').map((b) => ({ ...publicBet(b), actual: b.actual, removed: !!b.removed, publishedAt: b.publishedAt, order: b.order, trackedBy: followers.get(b.id) || 0 })),
      now: now(), leagueNames: leagueNames(), history: historyInfo(),
    };
  });

  // results: { betId: 'won' | 'lost' | 'void' | 'pending' }, actuals: { betId: number }
  on('admin', 'POST', '/api/admin/settle', ({ body }) => {
    const changes = new Map();
    const find = (betId) => store.get('bets', betId) || refuse(404, 'That bet no longer exists.');
    for (const [betId, value] of Object.entries(body.actuals || {})) {
      const bet = find(betId), actual = number(value, 'Final count', { max: 5000 });
      if (bet.legs) refuse(400, 'A bet builder has no single final count. Mark it won, lost or void.');
      if (bet.kickoff > now()) refuse(409, 'That match has not kicked off yet.');
      changes.set(betId, { result: judge(bet.side, bet.line, actual), actual });
    }
    for (const [betId, result] of Object.entries(body.results || {})) {
      if (!RESULTS.includes(result)) refuse(400, 'Unknown result.');
      const bet = find(betId);
      // Before kickoff only a void makes sense, for a match that is called off.
      if (bet.kickoff > now() && (result === 'won' || result === 'lost')) refuse(409, 'That match has not kicked off yet.');
      changes.set(betId, { result, actual: null });
    }
    if (!changes.size) refuse(400, 'Nothing to settle.');
    let fresh = 0;
    for (const [betId, patch] of changes) {
      const bet = find(betId);
      if (bet.result === 'pending' && patch.result !== 'pending' && bet.board === 'picks') fresh++;
      saveBet({ ...patch, settledAt: patch.result === 'pending' ? null : now() }, bet);
    }
    if (fresh) {
      const last = store.list('events').sort((a, b) => b.at - a.at)[0];
      // Settling match by match should read as one notice, not ten.
      if (last?.type === 'settle' && now() - last.at < HOUR) store.del('events', last.id);
      event('settle', 'New results are in the Spread');
    }
    return { settled: changes.size };
  });

  on('admin', 'PATCH', '/api/admin/bets/:id', ({ params, body }) => {
    const bet = store.get('bets', params.id) || refuse(404, 'That bet no longer exists.');
    const patch = {};
    if ('removed' in body) patch.removed = body.removed === true;
    if ('odds' in body) {
      Object.assign(patch, {
        odds: number(body.odds, 'Odds', { min: 1, max: 1000, above: true }),
        units: number(body.units, 'Stake', { min: 0, max: 1000, above: true }),
        modelOdds: number(body.modelOdds, 'Model odds', { min: 1, max: 1000, above: true }),
        minOdds: number(body.minOdds, 'Min odds', { min: 1, max: 1000 }),
        bookmaker: text(body.bookmaker, 40, 'Bookmaker'),
        league: text(body.league, 60, 'League', { required: false }),
        kickoff: number(body.kickoff, 'Kickoff', { max: 1e14 }),
      });
      if (!bet.legs) {
        patch.line = number(body.line, 'Line', { max: 1000 });
        if (bet.actual != null) patch.result = judge(bet.side, patch.line, bet.actual);
      }
    }
    // Kickoff and league belong to the match, so they follow to its other bets.
    if ('kickoff' in patch) {
      for (const b of store.list('bets')) {
        if (b.id !== bet.id && b.home === bet.home && b.away === bet.away && b.kickoff === bet.kickoff) saveBet({ kickoff: patch.kickoff, league: patch.league }, b);
      }
    }
    saveBet(patch, bet);
    if (bet.kickoff > now() || patch.kickoff > now()) touchBoard(bet.board);
    return { ok: true };
  });

  const adminUser = (u, tracked) => ({
    id: u.id, name: u.name, email: u.email, role: u.role, status: u.status, createdAt: u.createdAt,
    invited: !u.hash, resetAsked: !!u.resetAskedAt, tracked: tracked.get(u.id) || 0,
  });
  on('admin', 'GET', '/api/admin/users', () => {
    const tracked = new Map();
    for (const t of store.list('tracks')) tracked.set(t.userId, (tracked.get(t.userId) || 0) + 1);
    return { users: users().map((u) => adminUser(u, tracked)).sort((a, b) => (b.status === 'pending') - (a.status === 'pending') || a.name.localeCompare(b.name)) };
  });
  on('admin', 'POST', '/api/admin/users', ({ body }) => {
    const u = {
      id: id(), name: text(body.name, 80, 'Name'), email: email(body.email), hash: null,
      role: 'staker', status: 'active', createdAt: now(), seenAt: now(),
    };
    if (byEmail(u.email)) refuse(409, 'There is already an account with that email.');
    store.put('users', u);
    return { link: passwordLink(u) };
  });
  const findUser = (userId) => store.get('users', userId) || refuse(404, 'That account no longer exists.');
  const lastAdmin = (u) => u.role === 'admin' && users().filter((x) => x.role === 'admin' && x.status === 'active').length < 2;
  on('admin', 'POST', '/api/admin/users/:id/link', ({ params }) => {
    const u = findUser(params.id);
    if (u.status === 'blocked') refuse(409, 'Give this account access again first.');
    store.put('users', { ...u, resetAskedAt: null });
    return { link: passwordLink(u) };
  });
  on('admin', 'PATCH', '/api/admin/users/:id', ({ user, params, body }) => {
    const u = findUser(params.id), next = { ...u };
    if (body.status) {
      if (!['active', 'blocked'].includes(body.status)) refuse(400, 'Unknown status.');
      next.status = body.status;
    }
    if (body.role) {
      if (!['admin', 'staker'].includes(body.role)) refuse(400, 'Unknown role.');
      next.role = body.role;
    }
    if (u.id === user.id) refuse(409, 'You cannot change your own access.');
    if (lastAdmin(u)) refuse(409, 'There must be at least one admin.');
    store.put('users', next);
    if (next.status === 'blocked') endSessions(u.id);
    return { ok: true };
  });
  on('admin', 'DELETE', '/api/admin/users/:id', ({ user, params }) => {
    const u = findUser(params.id);
    if (u.id === user.id) refuse(409, 'You cannot delete your own account.');
    endSessions(u.id);
    for (const t of store.list('tracks')) if (t.userId === u.id) store.del('tracks', t.id);
    for (const r of store.list('resets')) if (r.userId === u.id) store.del('resets', r.id);
    store.del('users', u.id);
    return { ok: true };
  });

  on('admin', 'GET', '/api/admin/feedback', () => ({ feedback: store.list('feedback').sort((a, b) => a.done - b.done || b.at - a.at) }));
  on('admin', 'PATCH', '/api/admin/feedback/:id', ({ params, body }) => {
    const f = store.get('feedback', params.id) || refuse(404, 'That message no longer exists.');
    store.put('feedback', { ...f, done: body.done === true });
    return { ok: true };
  });

  on('admin', 'GET', '/api/admin/settings', () => settings());
  on('admin', 'PUT', '/api/admin/settings', ({ body }) => {
    const list = (v, max, each) => (Array.isArray(v) ? v.slice(0, max).map(each) : []);
    if (!validZone(body.timeZone)) refuse(400, 'Unknown time zone. Use a name like Europe/Copenhagen.');
    const s = {
      id: 'settings',
      siteName: text(body.siteName, 40, 'Site name'),
      tagline: text(body.tagline, 200, 'Tagline', { required: false }),
      contact: text(body.contact, 200, 'Contact', { required: false }),
      timeZone: body.timeZone,
      recommendedEv: number(body.recommendedEv, 'Recommended EV', { max: 500 }),
      signup: body.signup === 'closed' ? 'closed' : 'approval',
      telegramLink: link(body.telegramLink, 'Telegram link'),
      tools: list(body.tools, 12, (t) => ({ title: text(t.title, 60, 'Tool title'), text: text(t.text, 160, 'Tool text', { required: false }), url: link(t.url, 'Tool link', true) })),
      faq: list(body.faq, 40, (f) => ({ q: text(f.q, 160, 'Question'), a: text(f.a, 2000, 'Answer') })),
    };
    store.put('meta', s);
    return settings();
  });

  return {
    passwordLink: (mail) => { const u = byEmail(mail.toLowerCase()); return u ? passwordLink(u) : null; },
    needsSetup: () => !hasAdmin(),
    firstHistory(source, read) {
      if (store.get('history', 'history')) return null;
      try { return store.tx(() => importHistory(source, read())); } catch (e) { if (e instanceof Refused) return { error: e.message }; throw e; }
    },
    async handle({ method, path, body = {}, token = null, ip = 'local' }) {
      try {
        const { user, sessionId } = userFor(token);
        for (const r of routes) {
          const m = r.method === method && r.match.exec(path);
          if (!m) continue;
          if (r.access !== 'open') {
            if (!user) refuse(401, 'Log in to continue.');
            if (user.status !== 'active') refuse(403, 'Your account is waiting for approval.');
            if (r.access === 'admin' && user.role !== 'admin') refuse(403, 'Only an admin can do that.');
          }
          const args = { user, sessionId, body: body && typeof body === 'object' ? body : {}, params: m.groups || {}, ip };
          // Handlers that do not wait for anything run as one transaction.
          const out = r.run.constructor.name === 'AsyncFunction' ? await r.run(args) : store.tx(() => r.run(args));
          const { $session, ...data } = out;
          return { status: 200, data, session: $session };
        }
        refuse(404, 'Not found.');
      } catch (e) {
        if (e instanceof Refused) return { status: e.status, data: { error: e.message } };
        throw e;
      }
    },
  };
}
