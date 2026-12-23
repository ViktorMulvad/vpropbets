import { h, paint, $, $$, icon, api, toast, oops, dialog, confirmDialog, onSubmit, menu, multi, multiValue, options, pager, passwordField, rich, contactLink } from './ui.js';
import { performance, breakdowns, drawChart, verdict, periods, inPeriod } from './stats-view.js';
import { betTitle, units, ev } from '/shared/stats.js';
import { fmtKickoff, fmtDay, fmtDate } from '/shared/time.js';
import { openHistory } from '/shared/history.js';

const PER_PAGE = 10;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const panel = (title, body, sub) => h`<section class="panel"><header><h2>${title}</h2>${sub && h`<p>${sub}</p>`}</header><div class="body">${body}</div></section>`;
export const loading = h`<div class="loading">Loading…</div>`;

// The fixed bet format, exactly as it is written when publishing.
export const betLines = (b) => h`<div class="t">${betTitle(b)} <b>@ ${b.odds}</b> <span>(${units(b.units)})</span></div><div class="d">${b.bookmaker} · <i>Model odds: ${b.modelOdds}</i> · <i>Min odds: ${b.minOdds}</i></div>`;

// One match on one slip. `side` sits next to the match, `note` right under it.
export const slip = (m, when, bets, { side, note } = {}) => h`<section class="slip"><header><div><h3>${m.home} - ${m.away}</h3><p class="when">${when}</p></div>${side}</header>${note}<div class="tear"></div><div class="bets">${bets}</div></section>`;

export function groupByMatch(bets) {
  const out = new Map();
  for (const b of bets) {
    const key = `${b.home}|${b.away}|${b.kickoff}`;
    if (!out.has(key)) out.set(key, []);
    out.get(key).push(b);
  }
  return [...out.values()];
}

// ---- filters ---------------------------------------------------------------
function filterFields(f, opt, { ev: rec, units: withUnits = true, oddsHint, oddsPlaceholder = ['Any', 'Any'] }) {
  return h`
    <div class="field"><span class="label">Bookmakers</span>${multi('bookmakers', 'All bookmakers', opt.bookmakers, f.bookmakers)}<span class="hint">Leave blank for all bookmakers</span></div>
    <div class="field"><span class="label">Leagues</span>${multi('leagues', 'All leagues', opt.leagues, f.leagues)}<span class="hint">Leave blank for all leagues</span></div>
    <div class="field"><span class="label">Markets</span>${multi('markets', 'All markets', opt.markets, f.markets)}<span class="hint">Leave blank for all markets</span></div>
    <label class="field"><span class="label">Minimum EV (%)</span><input class="input" name="minEv" type="number" min="0" step="any" value="${f.minEv}"><span class="hint">Hide bets below this EV %. We recommend ${rec}% or higher.</span></label>
    <div class="field"><span class="label">Odds range</span><div class="pair"><label><small>Min</small><input class="input" name="minOdds" type="number" min="1" step="any" placeholder="${oddsPlaceholder[0]}" value="${f.minOdds ?? ''}"></label><label><small>Max</small><input class="input" name="maxOdds" type="number" min="1" step="any" placeholder="${oddsPlaceholder[1]}" value="${f.maxOdds ?? ''}"></label></div><span class="hint">${oddsHint}</span></div>
    ${withUnits && h`<label class="field"><span class="label">Minimum units</span><input class="input" name="minUnits" type="number" min="0" step="any" value="${f.minUnits}"><span class="hint">Hide bets staked below this many units</span></label>`}`;
}
function readFilters(root) {
  const num = (name, empty) => { const v = $(`[name=${name}]`, root)?.value; return v === undefined || v === '' ? empty : Number(v); };
  return {
    bookmakers: multiValue(root, 'bookmakers'), leagues: multiValue(root, 'leagues'), markets: multiValue(root, 'markets'),
    minEv: num('minEv', 0), minOdds: num('minOdds', null), maxOdds: num('maxOdds', null), minUnits: num('minUnits', 0),
  };
}
const marketsOf = (b) => [b.market, ...(b.legs || []).map((l) => l.market)];
const passes = (b, f) => (!f.bookmakers.length || f.bookmakers.includes(b.bookmaker))
  && (!f.leagues.length || f.leagues.includes(b.league))
  && (!f.markets.length || marketsOf(b).some((m) => f.markets.includes(m)))
  && ev(b.odds, b.modelOdds) >= f.minEv - 1e-9
  && (f.minOdds == null || b.odds >= f.minOdds) && (f.maxOdds == null || b.odds <= f.maxOdds)
  && b.units >= f.minUnits;

// ---- feed --------------------------------------------------------------------
let visit = null; // filters changed on the feed last until the page is reloaded
export const resetVisit = () => { visit = null; past = null; };

export async function feedPage(root, { me, settings, path }) {
  const board = path === '/feed/markets' ? 'markets' : 'picks';
  const picks = board === 'picks';
  let data = await api('GET', '/api/feed');
  visit ??= { ...me.filters };
  const f = visit;
  const onBoard = () => data.bets.filter((b) => b.board === board && b.kickoff > Date.now() + skew);
  let skew = data.now - Date.now();
  const odds = onBoard().map((b) => b.odds);

  paint(root, h`<div class="page feed"><div class="headline"><div><h1>Bets feed</h1><p data-count></p></div>
      <div class="seg"><a href="/feed"${picks ? h` aria-current="page"` : ''}>Published picks</a><a href="/feed/markets"${picks ? '' : h` aria-current="page"`}>All markets</a></div></div>
    <p class="lead">${picks
      ? h`These are the bets we stake ourselves, settled in the Spread. Open a bet to take it at your own bookmaker and track it on My bets. We recommend a minimum EV of ${settings.recommendedEv}% or higher. <a href="/help">How it works</a>`
      : h`Other prices with an edge. We do not stake these and they do not count in the Spread. Our own bets are under Published picks. We recommend a minimum EV of ${settings.recommendedEv}% or higher. <a href="/help">How it works</a>`}</p>
    <details class="filters" open><summary>Filters <span data-active></span>${icon.down}</summary><form class="filterbar" novalidate>${filterFields(f, data.options, {
      ev: settings.recommendedEv, units: picks, oddsHint: '',
      oddsPlaceholder: odds.length ? [Math.min(...odds), Math.max(...odds)] : ['Any', 'Any'],
    })}</form></details>
    <div data-list></div>
    ${settings.tools.length > 0 && h`<section class="more"><h2>More betting tools</h2><div class="tools">${settings.tools.map((t) => h`<a href="${t.url}" target="_blank" rel="noopener noreferrer"><div><b>${t.title}</b>${t.text}</div>${icon.right}</a>`)}</div></section>`}</div>`);
  // Filters fold away on a phone and are always there on a wide screen.
  const narrow = matchMedia('(max-width: 860px)'), fold = () => { $('.filters', root).open = !narrow.matches; };
  narrow.addEventListener('change', fold); fold();

  const list = $('[data-list]', root), form = $('form', root);
  function show() {
    const live = onBoard();
    const rows = live.filter((b) => passes(b, picks ? f : { ...f, minUnits: 0 }));
    const hidden = live.length - rows.length;
    const updated = data.updated[board];
    const head = picks ? `${plural(rows.length, 'bet')} · ${units(rows.reduce((s, b) => s + b.units, 0))} total` : `${plural(groupByMatch(rows).length, 'match').replace('matchs', 'matches')} · ${plural(rows.length, 'price')}`;
    paint($('[data-count]', root), h`${head}${updated && ` · Updated ${fmtKickoff(updated, settings.timeZone)}`}`);
    $('[data-active]', root).textContent = [...f.bookmakers, ...f.leagues, ...f.markets, f.minEv > 0 && `EV ${f.minEv}%+`, (f.minOdds != null || f.maxOdds != null) && `odds ${f.minOdds ?? 'any'} to ${f.maxOdds ?? 'any'}`, picks && f.minUnits > 0 && `${units(f.minUnits)}+`].filter(Boolean).join(', ') || 'none on';
    paint(list, h`${hidden > 0 && h`<div class="notice"><span>${plural(hidden, 'bet')} hidden by your filters.</span><button class="linkish" data-clear>Show all</button></div>`}
      ${rows.length ? h`<div class="slips">${groupByMatch(rows).map((g) => slip(g[0], fmtKickoff(g[0].kickoff, settings.timeZone), g.map((b) => h`<button class="bet" data-bet="${b.id}"><span>${betLines(b)}${b.track && h`<span class="tracked">Tracked</span>`}</span><span class="pick">${b.track ? 'Edit' : 'Track'}</span></button>`)))}</div>`
        : hidden ? h`<div class="panel empty"><h3>No bets match your filters</h3><p>Loosen a filter above, or show everything that is published.</p></div>`
        : h`<div class="panel empty"><h3>No upcoming ${picks ? 'picks' : 'markets'}</h3><p>${updated ? `Everything published so far has kicked off. Check back when the next ${picks ? 'picks are' : 'list is'} out.` : `Nothing has been published yet. ${picks ? 'New picks' : 'New markets'} show up here.`}</p></div>`}`);
  }
  show();

  const changed = () => { Object.assign(f, readFilters(form), picks ? {} : { minUnits: f.minUnits }); show(); };
  form.addEventListener('input', changed);
  form.addEventListener('submit', (e) => e.preventDefault());
  list.addEventListener('click', (e) => {
    if (e.target.closest('[data-clear]')) {
      Object.assign(f, { bookmakers: [], leagues: [], markets: [], minEv: 0, minOdds: null, maxOdds: null, minUnits: 0 });
      for (const i of $$('input', form)) if (i.type === 'checkbox') i.checked = false; else i.value = i.name === 'minEv' || i.name === 'minUnits' ? 0 : '';
      changed();
    }
    const b = e.target.closest('[data-bet]');
    if (b) trackDialog(data.bets.find((x) => x.id === b.dataset.bet), { settings, books: data.options.bookmakers, done: refresh });
  });
  async function refresh() {
    data = await api('GET', '/api/feed');
    skew = data.now - Date.now();
    if (root.isConnected) show();
  }
  // Picks appear and leave at kickoff without reloading the page.
  const timer = setInterval(() => { if (!document.hidden && !$('dialog')) refresh().catch(() => {}); }, 60000);
  const back = () => { if (!document.hidden && !$('dialog')) refresh().catch(() => {}); };
  document.addEventListener('visibilitychange', back);
  return () => { clearInterval(timer); narrow.removeEventListener('change', fold); document.removeEventListener('visibilitychange', back); };
}

// ---- track a bet ---------------------------------------------------------------
// `bet` is a feed bet, or a row from My bets when `row` is given.
function trackDialog(bet, { settings, books, done, row }) {
  const pub = row ? { ...bet, ...bet.published } : bet;
  const mine = row ? { id: bet.id, bookmaker: bet.bookmaker, odds: bet.odds, line: bet.line, units: bet.units } : bet.track;
  const now = mine || { bookmaker: pub.bookmaker, odds: pub.odds, line: pub.line, units: pub.units };
  const known = [...new Set([pub.bookmaker, ...books])];
  const other = !known.includes(now.bookmaker);
  dialog({
    title: `${bet.home} - ${bet.away}`,
    sub: fmtKickoff(bet.kickoff, settings.timeZone),
    body: h`<div class="bet"><div>${betLines(pub)}</div></div><div class="rule"></div><form novalidate>
      <div class="field"><label class="label" for="t-book">Bookmaker</label><select class="select" id="t-book" name="book">${options([...known.map((b) => [b, b]), ['', 'Other bookmaker']], other ? '' : now.bookmaker)}</select></div>
      <label class="field" data-other${other ? '' : h` hidden`}><span class="label">Name of the bookmaker</span><input class="input" name="otherBook" maxlength="40" value="${other ? now.bookmaker : ''}"></label>
      <div class="pair field">${bet.legs ? '' : h`<label><span class="label">Line</span><input class="input" name="line" inputmode="decimal" value="${now.line}"></label>`}<label><span class="label">Odds you got</span><input class="input" name="odds" inputmode="decimal" value="${now.odds}"></label></div>
      <label class="field"><span class="label">Stake (units)</span><input class="input" name="units" inputmode="decimal" value="${now.units}"></label>
      <p class="evline" data-ev></p><p class="formerr" role="alert"></p>
      <div class="actions end">${mine && h`<button type="button" class="btn quiet danger push" data-stop>Stop tracking</button>`}<button type="button" class="btn quiet" data-close>Cancel</button><button type="submit" class="btn hot">${mine ? 'Save' : 'Track bet'}</button></div></form>`,
    onOpen(el, close) {
      const form = $('form', el), out = $('[data-ev]', el);
      const num = (name) => Number(String(form.elements[name].value).trim().replace(',', '.') || NaN);
      const live = () => {
        $('[data-other]', el).hidden = form.elements.book.value !== '';
        const odds = num('odds'), moved = !bet.legs && num('line') !== pub.line;
        const low = !moved && odds < pub.minOdds;
        out.classList.toggle('warn', low);
        out.textContent = !(odds > 1) ? 'Enter the odds you got to see the EV.'
          : moved ? `Model odds are for the ${pub.line} line, so there is no EV for another line.`
          : `EV at ${odds}: ${ev(odds, pub.modelOdds) >= 0 ? '+' : ''}${ev(odds, pub.modelOdds).toFixed(1)}%.${low ? ` That is below min odds (${pub.minOdds}). Skip it or stake less.` : ''}`;
      };
      form.addEventListener('input', live); live();
      onSubmit(form, async (v) => {
        const body = { betId: bet.betId || bet.id, bookmaker: v.book || v.otherBook, odds: v.odds, units: v.units, ...(bet.legs ? {} : { line: v.line }) };
        await (mine ? api('PATCH', `/api/tracks/${mine.id}`, body) : api('POST', '/api/tracks', body));
        close(); toast(mine ? 'Saved' : 'Tracked. You find it on My bets'); await done();
      });
      $('[data-stop]', el)?.addEventListener('click', async () => {
        try { await api('DELETE', `/api/tracks/${mine.id}`); close(); toast('No longer tracked'); await done(); } catch (e) { oops(e); }
      });
    },
  });
}

// ---- my bets ---------------------------------------------------------------------
const picker = (name, label, list, value) => h`<select class="select" name="${name}" aria-label="${label}">${options(list, value)}</select>`;
const some = (rows, key, all) => [['', all], ...[...new Set(rows.map((r) => r[key]).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), 'en', { numeric: true })).map((x) => [x, x])];

export async function myBetsPage(root, { settings }) {
  let { bets } = await api('GET', '/api/tracks');
  const f = { days: '', league: '', result: '', source: '' };
  let page = 1, stop = () => {};
  const tz = settings.timeZone;

  function draw() {
    stop(); stop = () => {};
    if (!bets.length) {
      paint(root, h`<div class="page mid"><div class="headline"><h1>My bets</h1></div><div class="panel empty"><h3>No tracked bets yet</h3><p>Open a bet on the feed and choose Track bet. It shows up here with the odds you got, and your profit is counted when it is settled.</p><a class="btn hot" href="/feed">Go to the feed</a></div></div>`);
      return;
    }
    const rows = bets.filter((b) => inPeriod(b, f.days, Date.now(), tz) && (!f.league || b.league === f.league) && (!f.result || b.result === f.result) && (!f.source || b.source === f.source));
    paint(root, h`<div class="page"><div class="headline"><h1>My bets</h1></div><div class="selects">
        ${picker('days', 'Period', periods(bets, tz), f.days)}${picker('league', 'League', some(bets, 'league', 'All leagues'), f.league)}
        ${picker('result', 'Result', [['', 'All results'], ['won', 'Won'], ['lost', 'Lost'], ['void', 'Void'], ['pending', 'Pending']], f.result)}
        ${picker('source', 'Source', [['', 'All sources'], ['Published picks', 'Published picks'], ['Own picks', 'Own picks']], f.source)}</div>
      ${rows.length ? h`${performance(rows, 'Tracked')}${breakdowns(rows, [['source', 'source'], ['league', 'league'], ['market', 'market']])}
        <section class="panel" id="list"><header><h2>Tracked bets</h2></header><div class="body" data-list></div></section>` : h`<div class="panel empty"><h3>No bets match</h3><p>Change the choices above to see your bets.</p></div>`}</div>`);
    if (rows.length) { stop = drawChart(root, rows, tz); drawList(rows); }
  }
  function drawList(rows) {
    const pages = Math.ceil(rows.length / PER_PAGE);
    page = Math.min(page, pages);
    const box = $('[data-list]', root);
    paint(box, h`<p class="count">${plural(rows.length, 'bet')}</p><div class="bets">${rows.slice((page - 1) * PER_PAGE, page * PER_PAGE).map((b) => {
      const p = b.published;
      const pub = `Published ${b.bookmaker === p.bookmaker ? '' : `${p.bookmaker} `}${b.legs ? '' : `${p.line} `}@ ${p.odds} (${units(p.units)})`;
      return h`<div class="bet"><div><div class="m">${b.home} - ${b.away}</div><div class="t">${betTitle(b)} <b>@ ${b.odds}</b> <span>(${units(b.units)})</span></div><div class="d">${b.bookmaker}${b.legs && ' · Bet builder'} · ${pub} · ${fmtKickoff(b.kickoff, tz)}</div></div><div class="res">${verdict(b)}<button class="dots" data-more="${b.id}" aria-label="More for this bet">···</button></div></div>`;
    })}</div>${pager(page, pages)}`);
    box.onclick = (e) => {
      const go = e.target.closest('[data-page]'), more = e.target.closest('[data-more]');
      if (go) { page = +go.dataset.page; drawList(rows); $('#list', root).scrollIntoView({ block: 'start' }); }
      if (more) betMenu(more, bets.find((b) => b.id === more.dataset.more));
    };
  }
  async function reload() { bets = (await api('GET', '/api/tracks')).bets; if (root.isConnected) draw(); }
  function betMenu(anchor, b) {
    const set = (result) => async () => { try { await api('PATCH', `/api/tracks/${b.id}`, { result }); await reload(); } catch (e) { oops(e); } };
    const started = b.kickoff <= Date.now();
    menu(anchor, [
      ['Edit odds and stake', () => trackDialog(b, { settings, row: true, books: [...new Set(bets.map((x) => x.published.bookmaker))], done: reload })],
      ...(started ? [null, ['Set as won', set('won')], ['Set as lost', set('lost')], ['Set as void', set('void')]] : []),
      !!b.override && ['Use the published result', set(null)],
      null,
      ['Remove from My bets', async () => {
        if (!(await confirmDialog({ title: 'Remove this bet?', text: `${betTitle(b)} is taken off My bets and out of your profit.`, yes: 'Remove' }))) return;
        try { await api('DELETE', `/api/tracks/${b.id}`); toast('Removed'); await reload(); } catch (e) { oops(e); }
      }, 'danger'],
    ]);
  }
  root.onchange = (e) => { if (e.target.name in f) { f[e.target.name] = e.target.value; page = 1; const { name } = e.target; draw(); $(`[name=${name}]`, root)?.focus(); } };
  draw();
  return () => { stop(); root.onchange = null; };
}

// ---- spread ------------------------------------------------------------------------
// Results from before the site, fetched once per visit and again when they are replaced.
let past = null;
export async function pastBets(history, tz) {
  if (!history) return [];
  const key = `${history.version} ${history.source} ${tz}`;
  if (past?.key !== key) past = { key, bets: openHistory(await api('GET', '/api/history'), tz) };
  return past.bets;
}

export async function spreadPage(root, { settings }) {
  const tz = settings.timeZone, own = settings.siteName;
  const { bets: published, history } = await api('GET', '/api/spread');
  const older = await pastBets(history, tz);
  const bets = older.length ? [...published.map((b) => ({ ...b, source: own })), ...older].sort((a, b) => b.kickoff - a.kickoff) : published;
  const from = older.length ? history.source : ''; // set when the earlier bets are not the site's own
  const f = { days: '', source: '', league: '', bookmaker: '', market: '', units: '' };
  let page = 1, stop = () => {};
  const lists = bets.length && [
    ['days', 'Period', periods(bets, tz)], from && published.length > 0 && ['source', 'Source', [['', 'All sources'], [own, own], [from, from]]],
    ['league', 'League', some(bets, 'league', 'All leagues')], ['bookmaker', 'Bookmaker', some(bets, 'bookmaker', 'All bookmakers')], ['market', 'Market', some(bets, 'market', 'All markets')],
    ['units', 'Units', some(bets, 'units', 'All units').map(([v, l]) => [v, v === '' ? l : units(v)])],
  ].filter(Boolean);

  function draw() {
    stop(); stop = () => {};
    const rows = bets.filter((b) => inPeriod(b, f.days, Date.now(), tz) && (!f.source || b.source === f.source) && (!f.league || b.league === f.league) && (!f.bookmaker || b.bookmaker === f.bookmaker) && (!f.market || b.market === f.market) && (!f.units || String(b.units) === f.units));
    paint(root, h`<div class="page"><div class="headline"><div><h1>Spread</h1><p>${from
        ? `Every pick published on ${own}, and ${older.length} earlier bets from ${from}, ${fmtDate(older.at(-1).kickoff, tz)} to ${fmtDate(older[0].kickoff, tz)}.`
        : `Every pick we have published${older.length ? ` since ${fmtDate(older.at(-1).kickoff, tz)}` : ''}, with its result, newest first.`}</p></div></div>
      ${!bets.length ? h`<div class="panel empty"><h3>No picks published yet</h3><p>The record starts with the first published pick.</p></div>` : h`<div class="selects">${lists.map(([name, label, list]) => picker(name, label, list, f[name]))}</div>
      ${rows.length ? h`${performance(rows, from ? 'Bets' : 'Published')}${breakdowns(rows, [['bookmaker', 'bookmaker'], ['league', 'league'], ['market', 'market']])}<section class="panel" id="list"><header><h2>${from ? 'All bets' : 'Published bets'}</h2></header><div class="body" data-list></div></section>` : h`<div class="panel empty"><h3>No picks match</h3><p>Change the choices above to see the record.</p></div>`}`}</div>`);
    if (rows.length) { stop = drawChart(root, rows, tz); drawList(rows); }
  }
  function drawList(rows) {
    const pages = Math.ceil(rows.length / PER_PAGE), box = $('[data-list]', root);
    paint(box, h`<p class="count">${plural(rows.length, 'bet')}</p><div class="bets">${rows.slice((page - 1) * PER_PAGE, page * PER_PAGE).map((b) => h`<div class="bet"><div><div class="m">${b.home} - ${b.away}</div><div class="t">${betTitle(b)} <b>@ ${b.odds}</b> <span>(${units(b.units)})</span></div><div class="d">${b.bookmaker}${b.legs && ' · Bet builder'}${b.league && ` · ${b.league}`} · ${b.date ? fmtDay(b.kickoff, tz) : fmtKickoff(b.kickoff, tz, true)}</div></div><div class="res">${verdict(b)}</div></div>`)}</div>${pager(page, pages)}`);
    box.onclick = (e) => {
      const go = e.target.closest('[data-page]');
      if (go) { page = +go.dataset.page; drawList(rows); $('#list', root).scrollIntoView({ block: 'start' }); }
    };
  }
  root.onchange = (e) => { if (e.target.name in f) { f[e.target.name] = e.target.value; page = 1; const { name } = e.target; draw(); $(`[name=${name}]`, root)?.focus(); } };
  draw();
  return () => { stop(); root.onchange = null; };
}

// ---- account --------------------------------------------------------------------------
export async function accountPage(root, { me, settings, setSession, logout }) {
  const { options: opt } = await api('GET', '/api/feed');
  paint(root, h`<div class="page slim"><div class="headline"><h1>Account</h1></div>
    ${panel('Default filters', h`<p class="muted">Applied every time the feed loads. Changing the filters on the feed itself only lasts for that visit.</p><form data-filters novalidate><div class="rule"></div>${filterFields(me.filters, opt, { ev: settings.recommendedEv, oddsHint: 'Leave blank for no limit' })}<p class="formerr" role="alert"></p><hr class="rule"><button class="btn hot" type="submit">Save defaults</button></form>`)}
    ${panel('Membership', h`<p class="hint">Signed in as <b class="who">${me.email}</b></p><div class="rule"></div><div class="actions"><button class="btn" data-pw>Change password</button><button class="btn" data-out>Log out</button></div>${settings.contact && h`<p class="hint after">Questions about your access? Write to ${contactLink(settings.contact)}.</p>`}`)}
    ${settings.telegramLink && panel('Bet Alerts', h`<p class="muted">A private Telegram channel that tells you when new picks are published. The picks themselves stay here.</p><div class="rule"></div><a class="btn" href="${settings.telegramLink}" target="_blank" rel="noopener noreferrer">Join channel</a>`)}</div>`);
  const form = $('[data-filters]', root);
  form.addEventListener('input', () => readFilters(form));
  onSubmit(form, async () => { setSession(await api('PATCH', '/api/me/filters', readFilters(form))); resetVisit(); toast('Defaults saved'); });
  $('[data-out]', root).onclick = logout;
  $('[data-pw]', root).onclick = () => dialog({
    title: 'Change password',
    body: h`<form><input type="hidden" autocomplete="username" value="${me.email}">${passwordField('Current password', 'current', 'current-password')}${passwordField('New password', 'password', 'new-password')}<p class="formerr" role="alert"></p><div class="actions end"><button type="button" class="btn quiet" data-close>Cancel</button><button type="submit" class="btn hot">Change password</button></div></form>`,
    onOpen: (el, close) => onSubmit($('form', el), async (v) => { await api('POST', '/api/me/password', v); close(); toast('Password changed. Other devices are logged out'); }),
  });
}

// ---- help ------------------------------------------------------------------------------
export function helpPage(root, { settings }) {
  const faq = [...settings.faq,
    settings.telegramLink && { q: 'How do I hear about new picks?', a: `Join the [Telegram channel](${settings.telegramLink}). It pings you when picks are published.` },
  ].filter(Boolean);
  paint(root, h`<div class="page slim"><div class="headline"><h1>How it works</h1></div><section class="panel"><div class="body"><p class="muted">The questions we get most. If something is missing, use Give feedback.</p>
    ${faq.map((x) => h`<section class="qa"><h3>${x.q}</h3><p>${rich(x.a)}</p></section>`)}
    ${settings.contact && h`<section class="qa"><h3>How do I contact you?</h3><p>Write to ${contactLink(settings.contact)}, or use Give feedback for suggestions and bugs.</p></section>`}</div></section></div>`);
}

export function feedbackDialog(settings) {
  dialog({
    title: 'Give feedback', sub: 'What works, what does not, what is missing.',
    body: h`<form novalidate><label class="field"><span class="label">Your feedback</span><textarea class="area" name="message" rows="5" maxlength="4000" autofocus></textarea></label><p class="formerr" role="alert"></p>${settings.contact && h`<p class="hint">For anything about your access, write to ${contactLink(settings.contact)}.</p><div class="rule"></div>`}<div class="actions end"><button type="button" class="btn quiet" data-close>Cancel</button><button type="submit" class="btn hot">Send feedback</button></div></form>`,
    onOpen: (el, close) => onSubmit($('form', el), async (v) => { await api('POST', '/api/feedback', v); close(); toast('Thanks, your feedback is sent'); }),
  });
}
