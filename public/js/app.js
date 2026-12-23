import { h, paint, $, icon, logo, api, config, toast, oops, menu, closeMenu } from './ui.js';
import { feedPage, myBetsPage, spreadPage, accountPage, helpPage, feedbackDialog, loading, resetVisit } from './staker.js';
import { publishPage, resultsPage, stakersPage, feedbackPage, settingsPage } from './admin.js';
import { landing, waiting, setPassword, setup } from './gate.js';
import { fmtKickoff } from '/shared/time.js';

const STAKER = [['/feed', 'Feed', 'feed'], ['/my-bets', 'My bets', 'mine'], ['/spread', 'Spread', 'chart']];
const ADMIN = [['/admin', 'Publish', 'feed'], ['/admin/results', 'Results', 'check', 'toSettle'], ['/admin/stakers', 'Stakers', 'people', 'waiting'], ['/admin/feedback', 'Feedback', 'talk', 'feedback'], ['/admin/settings', 'Settings', 'tune']];
const PAGES = {
  '/feed': feedPage, '/feed/markets': feedPage, '/my-bets': myBetsPage, '/spread': spreadPage, '/account': accountPage, '/help': helpPage,
  '/admin': publishPage, '/admin/results': resultsPage, '/admin/stakers': stakersPage, '/admin/feedback': feedbackPage, '/admin/settings': settingsPage,
};
const TITLES = { '/feed': 'Feed', '/feed/markets': 'All markets', '/my-bets': 'My bets', '/spread': 'Spread', '/account': 'Account', '/help': 'How it works', '/admin': 'Publish', '/admin/results': 'Results', '/admin/stakers': 'Stakers', '/admin/feedback': 'Feedback', '/admin/settings': 'Settings' };

// The address bar, or a stand-in where the page cannot change its address.
export const nav = {
  now: () => location.pathname + location.search,
  set: (to, replace) => history[replace ? 'replaceState' : 'pushState'](null, '', to),
  origin: () => location.origin,
};
const app = $('#app');
let state = null, counts = {}, leave = null, ticket = 0;

export function go(to, replace = false) {
  if (nav.now() !== to) nav.set(to, replace);
  render();
}
function setSession(s, home = false) {
  state = s;
  if (home) go(s.user?.role === 'admin' ? '/admin' : '/feed', true);
}
async function reloadSession() { setSession(await api('GET', '/api/session')); render(); }
async function logout() {
  try { await api('POST', '/api/logout'); } catch (e) { return oops(e); }
  state = { ...state, user: null }; resetVisit(); counts = {};
  return reloadSession().then(() => go('/', true));
}
config.onSignedOut = () => { if (state?.user) { state.user = null; resetVisit(); toast('You are logged out. Log in again to continue.'); reloadSession().catch(() => {}); } };

const cleanPath = () => nav.now().split('?')[0].replace(/(.)\/$/, '$1');

function header(path) {
  const { user, settings, unseen } = state, admin = path.startsWith('/admin');
  const current = path.replace('/feed/markets', '/feed'), list = admin ? ADMIN : STAKER;
  return h`<header class="top${admin ? ' admin' : ''}"><div class="in">
    <button class="brand" data-brand aria-haspopup="menu">${logo(settings.siteName)}${icon.down}</button>
    <nav class="nav" aria-label="Main">${list.map(([to, label, pic, count]) => h`<a href="${to}"${to === current ? h` aria-current="page"` : ''}>${icon[pic]}${label}${counts[count] > 0 && h`<b>${counts[count]}</b>`}</a>`)}</nav>
    <div class="side">${admin ? h`<a class="tool" href="/feed">Staker page</a>` : h`${user.role === 'admin' && h`<a class="tool" href="/admin">Admin</a>`}<button class="tool wide" data-feedback>Give feedback</button>
      <a class="tool${user.role === 'admin' ? ' wide' : ''}" href="/help" aria-label="How it works" title="How it works">${icon.help}</a><button class="tool" data-bell aria-label="Notifications" title="Notifications">${icon.bell}${unseen > 0 && h`<span class="dot"></span>`}</button>`}
      <a class="tool" href="/account" aria-label="Account" title="Account">${icon.user}</a></div></div></header>`;
}

async function refreshCounts() {
  if (state?.user?.role !== 'admin') return;
  try { counts = await api('GET', '/api/admin/counts'); drawHeader(); } catch { /* the badge is only a hint */ }
}
function drawHeader() {
  const box = $('#head'), path = cleanPath();
  if (box && PAGES[path]) paint(box, header(path));
}

async function render() {
  const mine = ++ticket;
  leave?.(); leave = null; closeMenu();
  const { user, settings, setupNeeded } = state;
  let path = cleanPath();
  const ctx = {
    me: user, settings, path, query: new URLSearchParams(nav.now().split('?')[1] || ''), setSession, logout, refreshCounts, reloadSession,
    siteUrl: () => nav.origin(), refresh: () => reloadSession().catch(oops),
  };
  document.title = settings.siteName;
  if (path === '/set-password') return setPassword(app, ctx);
  if (setupNeeded) return setup(app, ctx);
  if (!user) return landing(app, ctx);
  if (user.status !== 'active') return waiting(app, ctx);
  if (!PAGES[path] || (path.startsWith('/admin') && user.role !== 'admin')) {
    path = ctx.path = user.role === 'admin' && !PAGES[path] ? '/admin' : '/feed';
    nav.set(path, true);
  }
  document.title = `${TITLES[path]} · ${settings.siteName}`;
  paint(app, h`<div id="head">${header(path)}</div><main></main>`);
  const root = $('main', app);
  scrollTo(0, 0);
  const slow = setTimeout(() => { if (mine === ticket && !root.innerHTML) paint(root, loading); }, 250);
  if (path.startsWith('/admin')) refreshCounts();
  try {
    const done = await PAGES[path](root, ctx);
    if (mine === ticket) leave = done; else done?.();
  } catch (e) {
    if (mine !== ticket || !state.user) return undefined;
    paint(root, h`<div class="page mid"><div class="panel empty"><h3>This page did not load</h3><p>${e.message}</p><button class="btn hot" data-retry>Try again</button></div></div>`);
    $('[data-retry]', root).onclick = render;
  } finally { clearTimeout(slow); }
  return undefined;
}

app.addEventListener('click', (e) => {
  if (e.target.closest('[data-feedback]')) return feedbackDialog(state.settings);
  const bell = e.target.closest('[data-bell]');
  if (bell) return api('GET', '/api/events').then(({ events }) => {
    menu(bell, events.length ? h`${events.map((n) => h`<div class="note${n.fresh ? ' fresh' : ''}"><p>${n.message}</p><small>${fmtKickoff(n.at, state.settings.timeZone)}</small></div>`)}` : h`<div class="note"><p>Nothing new yet</p><small>You see it here when picks are published or settled.</small></div>`);
    state.unseen = 0; $('.dot', bell)?.remove();
  }).catch(oops);
  const brand = e.target.closest('[data-brand]');
  if (brand) {
    const tools = state.settings.tools || [];
    return menu(brand, [
      ...(state.user.role === 'admin' ? [['Admin panel', '/admin'], ['Staker page', '/feed'], null] : []),
      ...tools.map((t) => [t.title, t.url]), ...(tools.length ? [null] : []),
      ['How it works', '/help'], ['Account', '/account'], ['Give feedback', () => feedbackDialog(state.settings)],
    ]);
  }
  return undefined;
});
// Links inside the site switch page without a reload, also in menus and dialogs.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="/"]');
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target) return;
  e.preventDefault();
  $('dialog')?.close();
  go(a.getAttribute('href'));
});
addEventListener('popstate', () => { if (state) render(); });

export async function start() {
  try { state = await api('GET', '/api/session'); } catch (e) {
    paint(app, h`<main class="gate one"><div class="in"><p class="lead">${e.message}</p><button class="btn hot" data-again>Try again</button></div></main>`);
    $('[data-again]').onclick = start;
    return;
  }
  render();
}
if (!globalThis.PREVIEW) start();
