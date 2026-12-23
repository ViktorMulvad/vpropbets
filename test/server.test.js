import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { bootPhp } from './php.js';
import { EXAMPLE, NOW } from './example.js';

async function boot(t, extra = {}) {
  const { clock, port, restart } = await bootPhp(t, { setup_code: 'setup-code', ...extra });
  const client = () => {
    let cookie = '';
    const call = async (method, path, body, headers = { 'x-requested-with': 'app' }) => {
      const r = await fetch(`http://127.0.0.1:${port()}${path}`, { method, headers: { ...headers, cookie }, body: body && JSON.stringify(body) });
      const set = r.headers.get('set-cookie');
      if (set) { cookie = set.split(';')[0]; call.setCookie = set; }
      return { status: r.status, headers: r.headers, data: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text() };
    };
    return call;
  };
  const admin = client();
  const made = await admin('POST', '/api/setup', { code: 'setup-code', siteName: 'My Tips', name: 'Admin', email: 'Admin@Example.com', password: 'password1' });
  assert.equal(made.status, 200);
  const staker = async (email = 's@example.com') => {
    const s = client();
    await s('POST', '/api/signup', { name: 'Staker', email, password: 'password2' });
    const { users } = (await admin('GET', '/api/admin/users')).data;
    await admin('PATCH', `/api/admin/users/${users.find((u) => u.email === email).id}`, { status: 'active' });
    return s;
  };
  return { client, admin, staker, clock, restart, port };
}

if (!process.env.TEST_DB) { console.log('TEST_DB is not set, so the server tests are skipped. See README.md.'); process.exit(0); }

test('publish, track, settle and read the record', async (t) => {
  const { admin, staker, clock, restart } = await boot(t);
  const s = await staker();
  const pub = await admin('POST', '/api/admin/publish', { text: EXAMPLE, board: 'picks' });
  assert.deepEqual(pub.data, { added: 7, upcoming: 7, skipped: 0 });

  const feed = (await s('GET', '/api/feed')).data;
  assert.equal(feed.bets.length, 7);
  assert.equal(feed.bets.reduce((x, b) => x + b.units, 0), 11);
  assert.ok(feed.bets.every((b) => b.track === null), 'the admin\'s "Tracked" lines are not the staker\'s');
  assert.deepEqual(feed.options.leagues, ['Ligue 1', 'Serie A']);
  assert.equal((await admin('GET', '/api/tracks')).data.bets.length, 2, '"Tracked" bets are on the admin\'s own My bets');

  const again = await admin('POST', '/api/admin/publish', { text: EXAMPLE, board: 'picks' });
  assert.equal(again.status, 409);

  const bet = feed.bets.find((b) => b.selection === 'Frosinone');
  const tracked = await s('POST', '/api/tracks', { betId: bet.id, bookmaker: 'Unibet', odds: '1,8', units: 1, line: 13.5 });
  assert.equal(tracked.status, 200);
  assert.equal((await s('POST', '/api/tracks', { betId: bet.id, bookmaker: 'Unibet', odds: 1.8, units: 1, line: 13.5 })).status, 409);
  assert.equal((await admin('POST', '/api/admin/settle', { actuals: { [bet.id]: 13 } })).status, 409, 'not before kickoff');

  clock.now = NOW + 12 * 36e5;
  assert.equal((await s('GET', '/api/feed')).data.bets.length, 3, 'started matches have left the feed');
  assert.equal((await s('POST', '/api/tracks', { betId: feed.bets[1].id, bookmaker: 'X', odds: 2, units: 1 })).status, 409);
  assert.equal((await admin('GET', '/api/admin/counts')).data.toSettle, 4);
  await admin('POST', '/api/admin/settle', { actuals: { [bet.id]: 13 } });

  await restart();
  const spread = (await s('GET', '/api/spread')).data.bets;
  assert.equal(spread.find((b) => b.id === bet.id).result, 'lost');
  assert.equal(spread.length, 7);
  const mine = (await s('GET', '/api/tracks')).data.bets;
  assert.equal(mine[0].result, 'won', '13 fouls: under 12.5 lost, but under 13.5 won');
  assert.equal((await s('PATCH', `/api/tracks/${mine[0].id}`, { result: 'void' })).data.result, 'void');
  assert.equal((await s('PATCH', `/api/tracks/${mine[0].id}`, { result: null })).data.result, 'won');
  assert.ok((await s('GET', '/api/events')).data.events.some((e) => e.message === '7 new picks published, 11u in total'));
});

test('text with a mistake publishes nothing', async (t) => {
  const { admin } = await boot(t);
  const r = await admin('POST', '/api/admin/publish', { text: EXAMPLE.replace('Min odds: 1.61', ''), board: 'picks' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /^Line/);
  assert.equal((await admin('GET', '/api/admin/bets')).data.bets.length, 0);
});

test('a chosen league is remembered, a cup is not', async (t) => {
  const { admin } = await boot(t);
  const text = (a, b) => `${a} - ${b}\nThu 29 Oct, 18:30\n\n${a} under 1.5 Cards @ 2 (1u)\nBetano · Model odds: 1.5 · Min odds: 1.7`;
  const guess = async (a, b) => (await admin('POST', '/api/admin/preview', { text: text(a, b) })).data.matches[0].league;
  assert.equal(await guess('Bari', 'Palermo'), '');
  await admin('POST', '/api/admin/publish', { text: text('Bari', 'Palermo'), leagues: ['Serie B'] });
  assert.equal(await guess('Palermo', 'Spezia'), 'Serie B');
  await admin('POST', '/api/admin/publish', { text: text('Roma', 'Porto'), leagues: ['Europa League'] });
  assert.equal(await guess('Roma', 'Lazio'), 'Serie A');
});

test('removed bets leave the feed and Spread but stay with stakers who tracked them', async (t) => {
  const { admin, staker } = await boot(t);
  const s = await staker();
  await admin('POST', '/api/admin/publish', { text: EXAMPLE });
  const bet = (await s('GET', '/api/feed')).data.bets[0];
  await s('POST', '/api/tracks', { betId: bet.id, bookmaker: 'Betano', odds: 1.95, units: 1 });
  await admin('PATCH', `/api/admin/bets/${bet.id}`, { removed: true });
  assert.equal((await s('GET', '/api/feed')).data.bets.length, 6);
  assert.equal((await s('GET', '/api/spread')).data.bets.length, 6);
  assert.equal((await s('GET', '/api/tracks')).data.bets.length, 1);
});

test('moving a kickoff moves the whole match', async (t) => {
  const { admin } = await boot(t);
  await admin('POST', '/api/admin/publish', { text: EXAMPLE });
  const all = async () => (await admin('GET', '/api/admin/bets')).data.bets;
  const bet = (await all()).find((b) => b.home === 'Fiorentina');
  await admin('PATCH', `/api/admin/bets/${bet.id}`, { ...bet, odds: 1.7, kickoff: bet.kickoff + 36e5 });
  const match = (await all()).filter((b) => b.home === 'Fiorentina');
  assert.deepEqual(new Set(match.map((b) => b.kickoff)), new Set([bet.kickoff + 36e5]));
  assert.deepEqual(match.map((b) => b.odds).sort(), [1.66, 1.7, 2]);
});

test('nobody sees bets or admin pages without access', async (t) => {
  const { admin, client, staker } = await boot(t);
  await admin('POST', '/api/admin/publish', { text: EXAMPLE });
  const visitor = client(), waiting = client(), ok = await staker();
  await waiting('POST', '/api/signup', { name: 'W', email: 'w@example.com', password: 'password3' });
  for (const path of ['/api/feed', '/api/spread', '/api/tracks']) {
    assert.equal((await visitor('GET', path)).status, 401);
    assert.equal((await waiting('GET', path)).status, 403);
    assert.equal((await ok('GET', path)).status, 200);
  }
  const calls = [['GET', 'counts'], ['GET', 'bets'], ['GET', 'users'], ['GET', 'feedback'], ['GET', 'settings'], ['PUT', 'settings'], ['POST', 'preview'], ['POST', 'publish'], ['POST', 'settle'], ['POST', 'users'], ['PATCH', 'bets/x'], ['PATCH', 'users/x'], ['DELETE', 'users/x'], ['POST', 'users/x/link'], ['PATCH', 'feedback/x']];
  for (const [m, p] of calls) {
    assert.equal((await visitor(m, `/api/admin/${p}`, m === 'GET' ? undefined : {})).status, 401, p);
    assert.equal((await ok(m, `/api/admin/${p}`, m === 'GET' ? undefined : {})).status, 403, p);
  }
  assert.equal((await visitor('GET', '/api/session')).data.settings.faq, undefined);
  const other = await staker('t@example.com'), bet = (await ok('GET', '/api/feed')).data.bets[0];
  const mine = (await ok('POST', '/api/tracks', { betId: bet.id, bookmaker: 'B', odds: 2, units: 1 })).data;
  assert.equal((await other('DELETE', `/api/tracks/${mine.id}`)).status, 404);
  assert.equal((await other('PATCH', `/api/tracks/${mine.id}`, { result: 'won' })).status, 404);
});

test('taking away access logs a staker out at once', async (t) => {
  const { admin, staker, client } = await boot(t);
  const s = await staker();
  const u = (await admin('GET', '/api/admin/users')).data.users.find((x) => x.role === 'staker');
  await admin('PATCH', `/api/admin/users/${u.id}`, { status: 'blocked' });
  assert.equal((await s('GET', '/api/feed')).status, 401);
  assert.equal((await client()('POST', '/api/login', { email: 's@example.com', password: 'password2' })).status, 403);
  assert.equal((await admin('POST', `/api/admin/users/${u.id}/link`)).status, 409);
  const me = (await admin('GET', '/api/admin/users')).data.users.find((x) => x.role === 'admin');
  assert.equal((await admin('PATCH', `/api/admin/users/${me.id}`, { status: 'blocked' })).status, 409);
});

test('invite and password links work once and run out', async (t) => {
  const { admin, client, clock } = await boot(t);
  const invite = async (email) => new URL((await admin('POST', '/api/admin/users', { name: 'N', email })).data.link, 'http://x').searchParams.get('token');
  const token = await invite('n@example.com'), n = client();
  assert.equal((await n('POST', '/api/set-password', { token, password: 'short' })).status, 400);
  assert.equal((await n('POST', '/api/set-password', { token, password: 'longenough' })).status, 200);
  assert.equal((await n('GET', '/api/feed')).status, 200);
  assert.equal((await client()('POST', '/api/set-password', { token, password: 'longenough2' })).status, 400);
  const late = await invite('late@example.com');
  clock.now += 8 * 864e5;
  assert.equal((await client()('POST', '/api/set-password', { token: late, password: 'longenough' })).status, 400);
});

test('a session lasts while it is used and ends after 60 quiet days', async (t) => {
  const { staker, clock } = await boot(t);
  const s = await staker();
  for (let i = 0; i < 4; i++) { clock.now += 40 * 864e5; assert.equal((await s('GET', '/api/feed')).status, 200); }
  clock.now += 61 * 864e5;
  assert.equal((await s('GET', '/api/feed')).status, 401);
});

test('sign-in safety: cookie flags, guessing, other sites, setup only once', async (t) => {
  const { admin, client, port } = await boot(t, { site_url: 'https://tips.example' });
  assert.match(admin.setCookie, /HttpOnly; SameSite=Lax; Max-Age=\d+; Secure/);
  assert.equal((await client()('POST', '/api/setup', { code: 'setup-code', siteName: 'X', name: 'X', email: 'x@example.com', password: 'password1' })).status, 409);
  assert.equal((await admin('POST', '/api/logout', {}, {})).status, 403, 'no header, so it could be another site');
  const guess = client();
  for (let i = 0; i < 10; i++) assert.equal((await guess('POST', '/api/login', { email: 'admin@example.com', password: `wrong${i}` })).status, 401);
  assert.equal((await guess('POST', '/api/login', { email: 'admin@example.com', password: 'password1' })).status, 429);
  const page = await client()('GET', '/spread');
  assert.match(page.data, /<div id="app">/);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
});

test('Telegram hears that picks are out, but never the picks', async (t) => {
  const got = [];
  const fake = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { got.push({ url: req.url, body: JSON.parse(b) }); res.end('{}'); }); });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  t.after(() => fake.close());
  const { admin } = await boot(t, { site_url: 'https://tips.example', telegram_bot_token: 'T', telegram_chat_id: '@c', telegram_base: `http://127.0.0.1:${fake.address().port}` });
  await admin('POST', '/api/admin/publish', { text: EXAMPLE });
  for (let i = 0; i < 50 && !got.length; i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(got, [{ url: '/botT/sendMessage', body: { chat_id: '@c', text: '7 new picks published, 11u in total\nhttps://tips.example' } }]);
});

const sheet = (n) => `Match,League,Date,Bet,Odds,Stake,Bookmaker,Result\n${Array.from({ length: n }, (_, i) => `Lens - Lyon,Ligue 1,2026-02-20,Lens over ${i}.5 Shots,1.9,1,Betano,0.9\n`).join('')}`;

test('earlier results: read in once, shown to stakers, replaced, renamed and removed by an admin', async (t) => {
  const { admin, staker, client, restart } = await boot(t, { sheet: `<?php exit; ?>\n${sheet(2)}` });
  const s = await staker(), info = async () => (await s('GET', '/api/spread')).data.history;
  assert.equal((await info()).count, 2, 'the sheet that comes with the site is there from the start');
  assert.equal((await client()('GET', '/api/history')).status, 401);
  const seen = (await s('GET', '/api/history')).data;
  assert.deepEqual([seen.source, seen.rows.length, 'notes' in seen], ['', 2, false]);
  for (const [m, body] of [['POST', { source: 'x', csv: sheet(1) }], ['PATCH', { source: 'x' }], ['DELETE']]) assert.equal((await s(m, '/api/admin/history', body)).status, 403);
  assert.equal((await admin('POST', '/api/admin/history', { source: 'Sheet', csv: sheet(3) + sheet(3).split('\n').slice(1).join('\n') })).data.count, 3, 'a row pasted twice counts once');
  const bad = await admin('POST', '/api/admin/history', { source: 'New', csv: sheet(1).replace('2026-02-20', '20 Feb') });
  assert.deepEqual([bad.status, (await info()).count], [400, 3], 'a bad file changes nothing');
  assert.equal((await admin('POST', '/api/admin/history', { source: 'New', csv: sheet(40000) })).data.count, 40000, 'a large sheet fits');
  await admin('PATCH', '/api/admin/history', { source: 'Renamed' });
  assert.equal((await info()).source, 'Renamed');
  assert.equal((await admin('PATCH', '/api/admin/history', { source: '' })).data.source, '', 'no source: the picks are our own');
  await admin('DELETE', '/api/admin/history');
  await restart();
  assert.equal(await info(), null, 'removed results do not come back by themselves');
});

test('locked out: with reset_admin the setup code opens the admin account, without it never', async (t) => {
  const extra = {}, { client, admin, restart } = await boot(t, extra);
  const reset = () => client()('POST', '/api/set-password', { token: 'setup-code', password: 'brandnew1' });
  assert.equal((await reset()).status, 400);
  await restart({ reset_admin: 'Admin@example.com' });
  assert.equal((await reset()).status, 200);
  assert.equal((await admin('GET', '/api/admin/counts')).status, 401, 'old logins have ended');
  assert.equal((await client()('POST', '/api/login', { email: 'admin@example.com', password: 'brandnew1' })).status, 200);
});

test('the browser can send every change as a POST', async (t) => {
  const { admin } = await boot(t);
  assert.equal((await admin('POST', '/api/me/filters?as=PATCH', { minEv: 3 })).data.user.filters.minEv, 3);
  assert.equal((await admin('POST', '/api/me/filters?as=GET', {})).status, 404);
});

test('two people at the same moment do not undo each other', async (t) => {
  const { admin, staker } = await boot(t);
  const both = await Promise.all([1, 2, 3, 4, 5, 6].map(() => admin('POST', '/api/admin/publish', { text: EXAMPLE })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409, 409, 409, 409, 409]);
  const s = await staker(), { bets } = (await s('GET', '/api/feed')).data;
  const same = await Promise.all([1, 2, 3, 4, 5].map(() => s('POST', '/api/tracks', { betId: bets[0].id, bookmaker: 'B', odds: 2, units: 1 })));
  assert.equal(same.filter((r) => r.status === 200).length, 1);
  await Promise.all(bets.map((b) => s('POST', '/api/tracks', { betId: b.id, bookmaker: 'B', odds: 2, units: 1 })));
  assert.equal((await s('GET', '/api/tracks')).data.bets.length, 7);
});

test('settings in config.php that are wrong are explained', async (t) => {
  const ask = async (extra) => { const { port, stop } = await bootPhp(t, extra); const r = await fetch(`http://127.0.0.1:${port()}/api/session`); const { error } = await r.json(); await stop(); return [r.status, error]; };
  assert.match((await ask({ db_host: '' })).join(' '), /^503 .*not connected to a database yet/);
  assert.match((await ask({ db_password: 'wrong' })).join(' '), /^503 .*user name or password/);
  assert.match((await ask({ db_name: 'vpb_no_such' })).join(' '), /^503 .*was not found/);
  assert.match((await ask({ db_host: '127.0.0.1:1' })).join(' '), /^503 .*cannot reach its database/);
});
