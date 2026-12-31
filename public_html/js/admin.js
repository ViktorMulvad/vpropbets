import { h, paint, $, $$, icon, api, toast, oops, dialog, confirmDialog, onSubmit, menu, options, pager, copyText } from './ui.js';
import { betLines, groupByMatch, slip, pastBets } from './staker.js';
import { verdict } from './stats-view.js';
import { betTitle, units, signed, breakdown, round2, profit } from '/shared/stats.js';
import { fmtKickoff, fmtDate, toLocalInput, fromLocalInput } from '/shared/time.js';
import { readHistory, openHistory, COLUMNS } from '/shared/history.js';

const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const EXAMPLE = `Frosinone - Lecce
Thu 29 Oct, 18:30

Frosinone under 12.5 Fouls @ 1.95 (1.25u)
Betano · Model odds: 1.55 · Min odds: 1.78`;

// ---- publish ----------------------------------------------------------------
const draft = { text: '', board: 'picks', leagues: {} }; // kept while moving between admin pages
const keep = {
  load() { try { Object.assign(draft, JSON.parse(sessionStorage.getItem('draft') || '{}')); } catch { /* storage is off */ } },
  save() { try { sessionStorage.setItem('draft', JSON.stringify(draft)); } catch { /* storage is off */ } },
};

export async function publishPage(root, { settings, refreshCounts }) {
  if (!draft.text) keep.load();
  const tz = settings.timeZone;
  paint(root, h`<div class="page"><div class="headline"><h1>Publish</h1></div><div class="publish">
    <section class="panel"><header><h2>Paste your bets</h2></header><div class="body">
      <div class="field"><span class="label">Publish to</span><div class="seg" role="group" aria-label="Publish to"><button type="button" data-board="picks">Published picks</button><button type="button" data-board="markets">All markets</button></div><span class="hint" data-boardhint></span></div>
      <label class="field"><span class="label">Bets</span><textarea class="area" id="paste" spellcheck="false" placeholder="Paste the whole list here, match by match"></textarea></label>
      <button type="button" class="btn small" data-clear>Clear</button></div></section>
    <section class="panel"><header><h2>What your stakers will see</h2></header><div class="body" data-preview></div></section></div></div>`);
  const area = $('#paste', root), out = $('[data-preview]', root);
  let latest = null, ticket = 0, timer;
  area.value = draft.text;

  const board = () => {
    for (const b of $$('[data-board]', root)) b.setAttribute('aria-pressed', b.dataset.board === draft.board);
    $('[data-boardhint]', root).textContent = draft.board === 'picks' ? 'Your own bets. They count in the Spread.' : 'Other prices with an edge. They never count in the Spread.';
  };
  const keyOf = (m) => `${m.home}|${m.away}`;
  const leagueList = () => latest.matches.map((m) => draft.leagues[keyOf(m)] ?? null);

  async function check() {
    const mine = ++ticket;
    keep.save();
    if (!area.value.trim()) {
      latest = null;
      paint(out, h`<div class="empty tight"><h3>Nothing pasted yet</h3><p>The format is fixed. Leave a blank line between bets, and start each match with its name and kickoff:</p><pre class="format">${EXAMPLE}</pre></div>`);
      return;
    }
    try {
      const r = await api('POST', '/api/admin/preview', { text: area.value, board: draft.board });
      if (mine !== ticket || !root.isConnected) return;
      latest = r;
      for (const m of r.matches) m.league = draft.leagues[keyOf(m)] ?? m.league;
      show();
    } catch (e) { if (mine === ticket) oops(e); }
  }

  function show() {
    const all = latest.matches.flatMap((m) => m.bets), fresh = all.filter((b) => !b.duplicate);
    const bad = latest.errors.length;
    paint(out, h`
      ${bad > 0 && h`<ul class="errs">${latest.errors.map((e) => h`<li><button type="button" data-line="${e.line}"><b>Line ${e.line}:</b> ${e.message}<q>${e.text}</q></button></li>`)}</ul>`}
      ${all.length > 0 && h`<div class="actions"><p class="count push">${plural(fresh.length, 'bet')} · ${units(fresh.reduce((s, b) => s + b.units, 0))} total${all.length > fresh.length && ` · ${all.length - fresh.length} already published, skipped`}</p>
        <button type="button" class="btn hot" data-publish${bad || !fresh.length ? h` disabled` : ''}>${bad ? `Fix ${plural(bad, 'line')} first` : `Publish ${plural(fresh.length, 'bet')}`}</button></div>`}
      ${latest.matches.map((m, i) => slip(m, m.kickoff ? fmtKickoff(m.kickoff, tz) : 'Date not understood', m.bets.map((b) => h`<div class="bet${b.duplicate ? ' dup' : ''}"><div>${b.modelOdds == null ? h`<div class="t">${betTitle(b)}</div>` : betLines(b)}${b.tracked && h`<span class="tracked">Tracked</span>`}${b.duplicate && h`<div class="warn">${b.duplicate === 'published' ? 'Already published' : 'Twice in this list'}, skipped</div>`}${b.warnings.map((w) => h`<div class="warn">${w}</div>`)}</div></div>`), {
        side: h`<label><span class="vh">League for ${m.home} - ${m.away}</span><input class="input" list="leagues" data-league="${i}" maxlength="60" placeholder="Choose league" value="${m.league}"></label>`,
        note: h`${m.started && h`<p class="warn">Already kicked off, so it skips the feed and goes to Results to be settled.</p>`}${m.warning && h`<p class="warn">${m.warning}</p>`}`,
      }))}
      <datalist id="leagues">${latest.leagueNames.map((l) => h`<option value="${l}">`)}</datalist>`);
  }

  area.addEventListener('input', () => {
    draft.text = area.value;
    const btn = $('[data-publish]', out);
    if (btn) btn.disabled = true; // until the preview shows this text
    clearTimeout(timer); timer = setTimeout(check, 200);
  });
  out.addEventListener('input', (e) => {
    const i = e.target.dataset.league;
    if (i !== undefined) { draft.leagues[keyOf(latest.matches[i])] = e.target.value.trim(); keep.save(); }
  });
  root.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.board) { draft.board = b.dataset.board; board(); check(); }
    if ('clear' in b.dataset) { area.value = draft.text = ''; draft.leagues = {}; check(); area.focus(); }
    if (b.dataset.line) {
      const lines = area.value.split('\n'), n = +b.dataset.line - 1;
      const start = lines.slice(0, n).join('\n').length + (n ? 1 : 0);
      area.focus(); area.setSelectionRange(start, start + (lines[n] || '').length);
      area.scrollTop = Math.max(0, n * 21 - 120);
    }
    if ('publish' in b.dataset) {
      b.disabled = true;
      try {
        const r = await api('POST', '/api/admin/publish', { text: area.value, board: draft.board, leagues: leagueList() });
        const late = r.added - r.upcoming;
        toast(`${plural(r.added, 'bet')} published${late ? `, ${late} already kicked off` : ''}`);
        area.value = draft.text = ''; draft.leagues = {}; keep.save();
        paint(out, h`<div class="empty tight"><h3>${plural(r.added, 'bet')} published</h3><p>${r.upcoming ? 'They are on the feed now and leave it at kickoff.' : ''} ${late ? `${plural(late, 'bet')} already kicked off and wait${late === 1 ? 's' : ''} under Results.` : ''}</p><a class="btn hot" href="${r.upcoming ? (draft.board === 'picks' ? '/feed' : '/feed/markets') : '/admin/results'}">${r.upcoming ? 'See the feed' : 'Go to Results'}</a></div>`);
        refreshCounts();
      } catch (x) { oops(x); b.disabled = false; }
    }
  };
  board(); await check();
  return () => { clearTimeout(timer); root.onclick = null; };
}

// ---- results ------------------------------------------------------------------
export async function resultsPage(root, { settings, refreshCounts }) {
  const tz = settings.timeZone;
  let data = await api('GET', '/api/admin/bets');
  let tab = null, page = 1;
  const per = 20;

  const groups = () => {
    const open = data.bets.filter((b) => !b.removed);
    const newest = (a, b) => b.kickoff - a.kickoff || a.order - b.order, soonest = (a, b) => a.kickoff - b.kickoff || a.order - b.order;
    return {
      settle: open.filter((b) => b.result === 'pending' && b.kickoff <= data.now).sort(soonest),
      upcoming: open.filter((b) => b.result === 'pending' && b.kickoff > data.now).sort(soonest),
      settled: open.filter((b) => b.result !== 'pending').sort(newest),
      removed: data.bets.filter((b) => b.removed).sort(newest),
    };
  };
  const meta = (b) => h`<div class="d">${b.bookmaker} · <i>Model odds: ${b.modelOdds}</i> · <i>Min odds: ${b.minOdds}</i>${b.board === 'markets' && ' · All markets'}${b.trackedBy > 0 && ` · tracked by ${b.trackedBy}`}</div>`;
  const title = (b) => h`<div class="t">${betTitle(b)} <b>@ ${b.odds}</b> <span>(${units(b.units)})</span></div>`;
  const dots = (b) => h`<button class="dots" data-more="${b.id}" aria-label="More for this bet">···</button>`;
  const countKey = (b) => `${b.selection} ${b.market}`;

  function show() {
    const g = groups();
    tab ??= g.settle.length || !g.upcoming.length ? 'settle' : 'upcoming';
    if (tab === 'earlier') g.earlier = [];
    const list = g[tab], tabs = [['settle', 'To settle'], ['upcoming', 'Upcoming'], ['settled', 'Settled'], ['removed', 'Removed'], ['earlier', 'Earlier']];
    const pages = Math.max(1, Math.ceil(list.length / per));
    page = Math.min(page, pages);
    const rows = tab === 'settle' ? list : list.slice((page - 1) * per, page * per);
    const empty = {
      settle: ['Nothing to settle', 'Bets show up here once their match has kicked off.'],
      upcoming: ['No upcoming bets', 'Publish bets and they are listed here until kickoff.'],
      settled: ['No settled bets yet', 'Settled bets move here, and you can still change a result.'],
      removed: ['Nothing removed', 'Removed bets land here, so you can put them back.'],
    }[tab];
    paint(root, h`<div class="page mid"><div class="headline"><h1>Results</h1>
      <div class="seg four" role="group" aria-label="Show">${tabs.map(([id, label]) => h`<button data-tab="${id}" aria-pressed="${String(id === tab)}">${label} (${id === 'earlier' ? data.history?.count ?? 0 : g[id].length})</button>`)}</div></div>
      ${tab === 'settled' && (list.length > 0 || data.history) && h`<div class="headline"><p>Every settled pick and your earlier results in one file, as they count in the Spread.</p><button class="btn small" data-download>Download as CSV</button></div>`}
      ${tab === 'earlier' ? h`<div data-earlier></div>` : !list.length ? h`<div class="panel empty"><h3>${empty[0]}</h3><p>${empty[1]}</p></div>`
        : tab === 'settle' ? h`<p class="lead">Type the final count and every bet on it is settled, also for stakers who took another line. Or mark a bet by hand.</p>${groupByMatch(rows).map((m) => {
          const counts = [...new Map(m.filter((b) => !b.legs).map((b) => [countKey(b), b])).keys()];
          return h`<div class="settling">${slip(m[0], h`${fmtKickoff(m[0].kickoff, tz)}${m[0].league && ` · ${m[0].league}`}`, m.map((b) => h`<div class="bet"><div>${title(b)}${meta(b)}</div><div class="verdict"><button data-set="won" data-id="${b.id}">Won</button><button data-set="lost" data-id="${b.id}">Lost</button><button data-set="void" data-id="${b.id}">Void</button>${dots(b)}</div></div>`), {
            side: counts.length > 0 && h`<form class="finals" data-match>${counts.map((c) => h`<label>${c}<input class="input" name="${c}" type="number" min="0" step="1" inputmode="numeric" placeholder="Final count" data-ids="${m.filter((b) => !b.legs && countKey(b) === c).map((b) => b.id).join(' ')}"></label>`)}<button class="btn hot" type="submit">Settle</button></form>`,
          })}</div>`;
        })}`
        : h`<section class="panel"><div class="body"><div class="bets">${rows.map((b) => h`<div class="bet"><div><div class="m">${b.home} - ${b.away}</div>${title(b)}${meta(b)}<div class="d">${fmtKickoff(b.kickoff, tz, true)}${b.league && ` · ${b.league}`}${b.actual != null && ` · Final count ${b.actual}`}</div></div><div class="res">${tab === 'removed' ? h`<button class="btn small" data-restore="${b.id}">Put back</button>` : h`${tab === 'settled' && verdict(b)}${dots(b)}`}</div></div>`)}</div>${pager(page, pages)}</div></section>`}</div>`);
    if (tab === 'earlier') earlier($('[data-earlier]', root)).catch(oops);
    for (const f of $$('[data-match]', root)) {
      onSubmit(f, async () => {
        const actuals = {};
        for (const i of $$('[data-ids]', f)) if (i.value !== '') for (const id of i.dataset.ids.split(' ')) actuals[id] = Number(i.value);
        if (!Object.keys(actuals).length) throw new Error('Type at least one final count first.');
        await settle({ actuals });
      });
    }
  }
  async function reload() { data = await api('GET', '/api/admin/bets'); refreshCounts(); if (root.isConnected) show(); }
  async function settle(body) {
    const before = Object.fromEntries(Object.keys({ ...body.actuals, ...body.results }).map((id) => [id, data.bets.find((b) => b.id === id)]));
    const r = await api('POST', '/api/admin/settle', body);
    await reload();
    toast(`${plural(r.settled, 'bet')} settled`, {
      action: 'Undo',
      onAction: async () => {
        const undo = { actuals: {}, results: {} };
        for (const [id, b] of Object.entries(before)) if (b.actual != null) undo.actuals[id] = b.actual; else undo.results[id] = b.result;
        try { await api('POST', '/api/admin/settle', undo); await reload(); } catch (e) { oops(e); }
      },
    });
  }
  // Made here in the browser from what the site already has, with the headings of the sheet.
  async function download() {
    const [{ rows }, { bets }] = await Promise.all([api('GET', '/api/history'), api('GET', '/api/admin/bets')]);
    const own = bets.filter((b) => !b.removed && b.board === 'picks' && b.result !== 'pending').sort((a, b) => a.kickoff - b.kickoff || a.order - b.order)
      .map((b) => [`${b.home} - ${b.away}`, b.league, toLocalInput(b.kickoff, tz).slice(0, 10), betTitle(b), b.odds, b.units, b.bookmaker, Math.round(profit(b) * 1e6) / 1e6]);
    const cell = (v) => (/[",;\r\n]/.test(v) ? `"${String(v).replaceAll('"', '""')}"` : v);
    const text = [COLUMNS, ...rows, ...own].map((r) => `${r.map(cell).join(',')}\r\n`).join('');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/csv;charset=utf-8' })); // the mark lets Excel read ø and é
    a.download = `spread-${toLocalInput(Date.now(), tz).slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    toast(`${plural(rows.length + own.length, 'bet')} downloaded`);
  }
  const patch = async (id, body, done) => { try { await api('PATCH', `/api/admin/bets/${id}`, body); toast(done); await reload(); } catch (e) { oops(e); } };

  root.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.tab) { tab = d.tab; page = 1; show(); $(`[data-tab=${tab}]`, root).focus(); }
    if (d.page) { page = +d.page; show(); scrollTo(0, 0); }
    if (d.set) { b.disabled = true; try { await settle({ results: { [d.id]: d.set } }); } catch (x) { oops(x); b.disabled = false; } }
    if (d.download != null) { b.disabled = true; await download().catch(oops); b.disabled = false; }
    if (d.restore) patch(d.restore, { removed: false }, 'Put back');
    if (d.more) {
      const bet = data.bets.find((x) => x.id === d.more), set = (result) => () => settle({ results: { [bet.id]: result } }).catch(oops);
      const started = bet.kickoff <= data.now;
      menu(b, [
        ['Edit bet', () => editDialog(bet)],
        ...(bet.result !== 'pending' ? [null, ['Change to won', set('won')], ['Change to lost', set('lost')], ['Change to void', set('void')], ['Back to pending', set('pending')]]
          : started ? [] : [['Void, match is off', set('void')]]),
        null,
        ['Remove bet', async () => {
          if (await confirmDialog({ title: 'Remove this bet?', text: `${betTitle(bet)} leaves the feed and the Spread. Stakers who tracked it keep it on My bets. You can put it back under Removed.`, yes: 'Remove' })) patch(bet.id, { removed: true }, 'Removed');
        }, 'danger'],
      ]);
    }
  };

  // ---- results from before the site, read from a sheet
  const sum = (rows) => { const { total: t } = breakdown(rows, 'source'); return `${signed(t.profit)} profit on ${units(t.staked)} staked, ROI ${round2(t.roi).toFixed(2)}%, average odds ${round2(t.odds).toFixed(2)}, average stake ${units(t.stake)}.`; };
  const span = (rows) => `${plural(rows.length, 'bet')} from ${fmtDate(rows.at(-1).kickoff, tz)} to ${fmtDate(rows[0].kickoff, tz)}.`;
  const some = (rows) => `${rows.slice(0, 25).join(', ')}${rows.length > 25 ? ` and ${rows.length - 25} more` : ''}`;
  const remarks = (n) => n && [
    [n.comma, 'written with a comma', 'Read as numbers here. The sheet itself may leave them out of its sums.'],
    [n.odd, 'with a result that does not follow from odds and stake', 'The result in the sheet is used as it stands.'],
    [n.twice, 'exactly like an earlier row', 'Each bet is counted once.'],
    [n.open, 'without a result', 'Left out.'],
  ].filter(([rows]) => rows.length).map(([rows, what, then]) => h`<div class="remark"><p><b>${plural(rows.length, 'row')} ${what}.</b> ${then}</p><p class="hint">Row ${some(rows)}</p></div>`);
  const chooser = (label, cls) => h`<label class="btn${cls}"><input class="vh" type="file" accept=".csv,text/csv" data-file>${label}</label>`;

  async function earlier(box) {
    const info = data.history;
    if (!info) {
      paint(box, h`<section class="panel"><header><h2>Results from before the site</h2><p>Bring them in from a sheet, and they count in the Spread.</p></header><div class="body"><p>Save the sheet as CSV. In Google Sheets that is File, Download, Comma-separated values. The first row must hold these headings:</p><pre class="format">${COLUMNS.join(', ')}</pre><p class="hint after">Date is written like 2026-06-01, and Result is the profit in units.</p><div class="rule"></div>${chooser('Choose CSV file', ' hot')}</div></section>`);
    } else {
      const [rows, full] = await Promise.all([pastBets(info, tz), api('GET', '/api/history')]);
      if (!box.isConnected) return;
      paint(box, h`<section class="panel"><header><h2>${info.source || 'Your earlier picks'}</h2><p>${span(rows)}</p></header><div class="body"><p>${sum(rows)}</p><div class="rule"></div>${remarks(full.notes)}
        <form class="copy named" data-rename><label class="field"><span class="label">Source</span><input class="input" name="source" maxlength="60" value="${info.source}"><span class="hint">Leave this empty for your own picks. With a name, your stakers see that the bets come from there.</span></label><button class="btn" type="submit">Save source</button></form>
        <div class="actions">${chooser('Replace with a new file', '')}<button class="btn quiet danger" data-forget>Remove</button></div></div></section>`);
      onSubmit($('[data-rename]', box), async (v) => { await api('PATCH', '/api/admin/history', v); toast('Saved'); await reload(); });
      $('[data-forget]', box).onclick = async () => {
        if (!(await confirmDialog({ title: 'Remove the earlier results?', text: `${plural(info.count, 'bet')} leave the Spread. You can bring them back from the file.`, yes: 'Remove' }))) return;
        try { await api('DELETE', '/api/admin/history'); toast('Removed'); await reload(); } catch (e) { oops(e); }
      };
    }
    $('[data-file]', box).onchange = async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (file) importDialog(await file.text());
    };
  }
  function importDialog(csv) {
    const read = readHistory(csv);
    if (read.errors.length) {
      dialog({ title: 'This file cannot be read yet', wide: true, body: h`<p class="muted">Nothing is changed. Correct ${plural(read.errors.length, 'row')} in the sheet and choose the file again.</p><div class="rule"></div><ul class="errs">${read.errors.slice(0, 12).map((x) => h`<li><p><b>Row ${x.row}:</b> ${x.message}</p></li>`)}</ul>${read.errors.length > 12 && h`<p class="hint">And ${read.errors.length - 12} more.</p>`}<div class="actions end"><button class="btn" data-close>Close</button></div>` });
      return;
    }
    const rows = openHistory({ source: '', rows: read.rows }, tz);
    dialog({
      title: `Read in ${plural(rows.length, 'bet')}?`, sub: span(rows), wide: true,
      body: h`<form novalidate><p>${sum(rows)}</p><div class="rule"></div>${remarks(read.notes)}<label class="field"><span class="label">Source</span><input class="input" name="source" maxlength="60" value="${data.history?.source ?? ''}"><span class="hint">Leave this empty for your own picks. With a name, your stakers see that the bets come from there.</span></label>${data.history && h`<p class="hint">These take the place of the ${plural(data.history.count, 'bet')} that are there now.</p><div class="rule"></div>`}<p class="formerr" role="alert"></p><div class="actions end"><button type="button" class="btn quiet" data-close>Cancel</button><button type="submit" class="btn hot">Read in</button></div></form>`,
      onOpen: (el, close) => onSubmit($('form', el), async (v) => { const r = await api('POST', '/api/admin/history', { source: v.source, csv }); close(); toast(`${plural(r.count, 'bet')} read in`); await reload(); }),
    });
  }

  function editDialog(b) {
    dialog({
      title: `${b.home} - ${b.away}`, sub: betTitle(b), wide: true,
      body: h`<form novalidate><div class="row2">
        ${!b.legs && h`<label class="field"><span class="label">Line</span><input class="input" name="line" inputmode="decimal" value="${b.line}"></label>`}
        <label class="field"><span class="label">Odds</span><input class="input" name="odds" inputmode="decimal" value="${b.odds}"></label>
        <label class="field"><span class="label">Stake (units)</span><input class="input" name="units" inputmode="decimal" value="${b.units}"></label>
        <label class="field"><span class="label">Bookmaker</span><input class="input" name="bookmaker" maxlength="40" value="${b.bookmaker}"></label>
        <label class="field"><span class="label">Model odds</span><input class="input" name="modelOdds" inputmode="decimal" value="${b.modelOdds}"></label>
        <label class="field"><span class="label">Min odds</span><input class="input" name="minOdds" inputmode="decimal" value="${b.minOdds}"></label>
        <label class="field"><span class="label">Kickoff (${tz})</span><input class="input" type="datetime-local" name="kickoff" value="${toLocalInput(b.kickoff, tz)}"></label>
        <label class="field"><span class="label">League</span><input class="input" name="league" list="edit-leagues" maxlength="60" value="${b.league}"><datalist id="edit-leagues">${data.leagueNames.map((l) => h`<option value="${l}">`)}</datalist></label></div>
        <p class="hint">Kickoff and league change for every bet on this match.</p><div class="rule"></div><p class="formerr" role="alert"></p>
        <div class="actions end"><button type="button" class="btn quiet" data-close>Cancel</button><button type="submit" class="btn hot">Save changes</button></div></form>`,
      onOpen: (el, close) => onSubmit($('form', el), async (v) => {
        const kickoff = fromLocalInput(v.kickoff, tz);
        if (kickoff == null) throw new Error('Choose the kickoff date and time.');
        await api('PATCH', `/api/admin/bets/${b.id}`, { ...v, kickoff });
        close(); toast('Saved'); await reload();
      }),
    });
  }
  show();
  return () => { root.onclick = null; };
}

// ---- stakers ----------------------------------------------------------------------
export async function stakersPage(root, { me, settings, siteUrl, refreshCounts }) {
  let { users } = await api('GET', '/api/admin/users');
  const chip = (u) => [
    u.role === 'admin' && h`<span class="chip hot">Admin</span>`,
    u.status === 'pending' && h`<span class="chip wait">Waiting for approval</span>`,
    u.status === 'blocked' && h`<span class="chip off">No access</span>`,
    u.status === 'active' && u.invited && h`<span class="chip">Invited, no password yet</span>`,
    u.status === 'active' && u.resetAsked && h`<span class="chip wait">Asked for a new password</span>`,
  ];
  function show() {
    paint(root, h`<div class="page slim"><div class="headline"><h1>Stakers</h1></div><section class="panel"><header><h2>Invite a staker</h2></header><div class="body"><form data-invite novalidate><div class="row2">
        <label class="field"><span class="label">Name</span><input class="input" name="name" maxlength="80" autocomplete="off"></label><label class="field"><span class="label">Email</span><input class="input" type="email" name="email" autocomplete="off"></label></div>
        <p class="formerr" role="alert"></p><button class="btn hot" type="submit">Create invite link</button><p class="hint after">You get a personal link to send them. ${settings.signup === 'closed' ? 'Sign up is closed, so this is the only way in.' : 'They can also sign up themselves and wait for you to approve them.'}</p></form></div></section>
      <section class="panel"><header><h2>Everyone</h2></header><div class="body"><p class="count">${plural(users.filter((u) => u.status === 'active').length, 'account')} with access</p><div class="people">${users.map((u) => h`<div class="person"><div><b>${u.name}</b>${chip(u)}<small>${u.email} · ${plural(u.tracked, 'tracked bet')}</small></div><div class="actions">${u.status === 'pending' ? h`<button class="btn small hot" data-act="approve" data-id="${u.id}">Approve</button><button class="btn small" data-act="delete" data-id="${u.id}">Decline</button>` : u.id === me.id ? h`<span class="hint">You</span>` : h`${u.resetAsked && u.status === 'active' && h`<button class="btn small hot" data-act="link" data-id="${u.id}">Password link</button>`}<button class="btn small" data-act="more" data-id="${u.id}">Manage</button>`}</div></div>`)}</div></div></section></div>`);
    const form = $('[data-invite]', root);
    onSubmit(form, async (v) => { const { link } = await api('POST', '/api/admin/users', v); await reload(); linkDialog(link, v.name, true); });
  }
  async function reload() { users = (await api('GET', '/api/admin/users')).users; refreshCounts(); if (root.isConnected) show(); }
  function linkDialog(link, name, fresh) {
    dialog({
      title: fresh ? `Invite for ${name}` : `Password link for ${name}`,
      body: h`<p class="muted">Send this link to ${name}. It lets them choose ${fresh ? 'a password and log in' : 'a new password'}, works once and runs out after 7 days.</p><div class="rule"></div><div class="copy"><input class="input" readonly aria-label="Link" value="${siteUrl()}${link}"><button class="btn hot" data-copy>Copy link</button></div>`,
      onOpen: (el) => { $('[data-copy]', el).onclick = () => copyText($('input', el)); },
    });
  }
  const run = async (fn, done) => { try { await fn(); if (done) toast(done); await reload(); } catch (e) { oops(e); } };
  root.onclick = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const u = users.find((x) => x.id === b.dataset.id), url = `/api/admin/users/${u.id}`;
    const link = () => run(async () => { const r = await api('POST', `${url}/link`); linkDialog(r.link, u.name); });
    const remove = async () => {
      const yes = u.status === 'pending' ? 'Decline' : 'Delete account';
      if (await confirmDialog({ title: `${yes === 'Decline' ? 'Decline' : 'Delete'} ${u.name}?`, text: u.status === 'pending' ? 'Their sign up is deleted. They can sign up again.' : `Their account and ${plural(u.tracked, 'tracked bet')} are deleted. This cannot be undone.`, yes })) run(() => api('DELETE', url), 'Deleted');
    };
    if (b.dataset.act === 'approve') run(() => api('PATCH', url, { status: 'active' }), `${u.name} now has access`);
    if (b.dataset.act === 'delete') remove();
    if (b.dataset.act === 'link') link();
    if (b.dataset.act === 'more') {
      menu(b, u.status === 'blocked' ? [['Give access again', () => run(() => api('PATCH', url, { status: 'active' }), 'Access is back')], null, ['Delete account', remove, 'danger']] : [
        [u.invited ? 'New invite link' : 'New password link', link],
        [u.role === 'admin' ? 'Make staker' : 'Make admin', async () => {
          if (u.role === 'admin' || await confirmDialog({ title: `Make ${u.name} an admin?`, text: 'Admins can publish and settle bets, manage stakers and change every setting.', yes: 'Make admin', danger: false })) run(() => api('PATCH', url, { role: u.role === 'admin' ? 'staker' : 'admin' }), 'Saved');
        }],
        null,
        ['Take away access', async () => { if (await confirmDialog({ title: `Take away access for ${u.name}?`, text: 'They are logged out right away and cannot log in. Their tracked bets are kept.', yes: 'Take away access' })) run(() => api('PATCH', url, { status: 'blocked' }), 'Access removed'); }, 'danger'],
        ['Delete account', remove, 'danger'],
      ]);
    }
  };
  show();
  return () => { root.onclick = null; };
}

// ---- feedback -----------------------------------------------------------------------
export async function feedbackPage(root, { settings, refreshCounts }) {
  async function show() {
    const { feedback } = await api('GET', '/api/admin/feedback');
    paint(root, h`<div class="page slim"><div class="headline"><h1>Feedback</h1></div><section class="panel"><div class="body">${feedback.length ? feedback.map((f) => h`<article class="msg${f.done ? ' done' : ''}"><b>${f.name}</b> <span class="hint">${f.email} · ${fmtKickoff(f.at, settings.timeZone, true)}</span><p>${f.message}</p><button class="btn small" data-id="${f.id}" data-done="${String(!f.done)}">${f.done ? 'Mark as open' : 'Mark as done'}</button></article>`) : h`<div class="empty"><h3>No feedback yet</h3><p>What your stakers write under Give feedback lands here.</p></div>`}</div></section></div>`);
  }
  root.onclick = async (e) => {
    const b = e.target.closest('[data-done]');
    if (!b) return;
    try { await api('PATCH', `/api/admin/feedback/${b.dataset.id}`, { done: b.dataset.done === 'true' }); refreshCounts(); await show(); } catch (x) { oops(x); }
  };
  await show();
  return () => { root.onclick = null; };
}

// ---- settings -------------------------------------------------------------------------
export async function settingsPage(root, { reloadSession }) {
  const s = await api('GET', '/api/admin/settings');
  const lists = {
    tools: { rows: s.tools, blank: { title: '', text: '', url: '' }, draw: (t) => h`<div class="row2"><label class="field"><span class="label">Title</span><input class="input" data-k="title" maxlength="60" value="${t.title}"></label><label class="field"><span class="label">Link</span><input class="input" data-k="url" placeholder="https://" value="${t.url}"></label></div><label class="field"><span class="label">Text</span><input class="input" data-k="text" maxlength="160" value="${t.text}"></label>` },
    faq: { rows: s.faq, blank: { q: '', a: '' }, draw: (f) => h`<label class="field"><span class="label">Question</span><input class="input" data-k="q" maxlength="160" value="${f.q}"></label><label class="field"><span class="label">Answer</span><textarea class="area" data-k="a" rows="3" maxlength="2000">${f.a}</textarea></label>` },
  };
  const zones = Intl.supportedValuesOf?.('timeZone') || [];
  const field = (name, label, value, hint, extra = '') => h`<label class="field"><span class="label">${label}</span><input class="input" name="${name}" value="${value}"${extra}>${hint && h`<span class="hint">${hint}</span>`}</label>`;
  paint(root, h`<div class="page slim"><div class="headline"><h1>Settings</h1></div><form novalidate>
    <section class="panel"><header><h2>Site</h2></header><div class="body">
      ${field('siteName', 'Site name', s.siteName, 'Shown in the corner, on the login page and in the browser tab.')}
      ${field('tagline', 'Text on the login page', s.tagline)}
      ${field('contact', 'Contact', s.contact, 'An email address or an https:// link. Stakers see it when they are stuck.')}
      <div class="row2">${field('timeZone', 'Time zone', s.timeZone, 'Kickoffs are read and shown in this time zone.', h` list="zones"`)}${field('recommendedEv', 'Recommended minimum EV (%)', s.recommendedEv, 'Also the default filter for new stakers, so bets below it start out hidden.', h` type="number" min="0" step="any"`)}</div>
      <datalist id="zones">${zones.map((z) => h`<option value="${z}">`)}</datalist>
      <label class="field"><span class="label">Sign up</span><select class="select" name="signup">${options([['approval', 'Anyone can sign up, you approve them'], ['closed', 'Closed, by invite only']], s.signup)}</select></label>
      ${field('telegramLink', 'Telegram channel', s.telegramLink, 'An invite link, https://t.me/… Shown under Bet Alerts on the account page.')}</div></section>
    <section class="panel"><header><h2>More betting tools</h2></header><div class="body"><p class="muted">Links shown under the feed. With none, the box is hidden.</p><div class="rule"></div><div data-list="tools"></div></div></section>
    <section class="panel"><header><h2>How it works</h2></header><div class="body"><p class="muted">The help page. Write a link as [text](https://…) or [My bets](/my-bets).</p><div class="rule"></div><div data-list="faq"></div>
      <div class="sticky"><p class="formerr" role="alert"></p><button class="btn hot" type="submit">Save settings</button></div></div></section></form></div>`);

  const read = (name) => $$(`[data-list=${name}] .item`, root).map((el) => Object.fromEntries($$('[data-k]', el).map((i) => [i.dataset.k, i.value])));
  const drawList = (name) => {
    const l = lists[name];
    paint($(`[data-list=${name}]`, root), h`${l.rows.map((r, i) => h`<div class="item">${l.draw(r)}<div class="actions"><button type="button" class="btn small quiet" data-move="${name} ${i} -1"${i ? '' : h` disabled`}>Move up</button><button type="button" class="btn small quiet" data-move="${name} ${i} 1"${i < l.rows.length - 1 ? '' : h` disabled`}>Move down</button><button type="button" class="btn small quiet danger" data-drop="${name} ${i}">Remove</button></div></div>`)}<button type="button" class="btn small" data-add="${name}">${icon.plus} Add ${name === 'tools' ? 'link' : 'question'}</button><div class="rule"></div>`);
  };
  drawList('tools'); drawList('faq');
  root.onclick = (e) => {
    const b = e.target.closest('[data-add],[data-drop],[data-move]');
    if (!b) return;
    const [name, at, by] = (b.dataset.add || b.dataset.drop || b.dataset.move).split(' '), l = lists[name];
    l.rows = read(name);
    if (b.dataset.add) l.rows.push({ ...l.blank });
    if (b.dataset.drop) l.rows.splice(+at, 1);
    if (b.dataset.move) l.rows.splice(+at + +by, 0, l.rows.splice(+at, 1)[0]);
    drawList(name);
    if (b.dataset.add) $$(`[data-list=${name}] .item`, root).at(-1).querySelector('input').focus();
  };
  onSubmit($('form', root), async (v) => {
    await api('PUT', '/api/admin/settings', { ...v, tools: read('tools'), faq: read('faq') });
    await reloadSession(); toast('Settings saved');
  });
  return () => { root.onclick = null; };
}
