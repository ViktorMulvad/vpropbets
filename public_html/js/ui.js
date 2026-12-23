// Small building blocks: safe HTML, server calls, dialogs, menus, toasts.
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
export const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Booleans print nothing, so `cond && h`…`` works. Write String(x) for aria-pressed and the like.
const put = (x) => (x == null || x === false || x === true ? '' : x instanceof Safe ? x.s : Array.isArray(x) ? x.map(put).join('') : esc(x));
export const h = (strings, ...values) => new Safe(strings.reduce((a, s, i) => a + s + (i < values.length ? put(values[i]) : ''), ''));
export const paint = (el, safe) => { el.innerHTML = put(safe); return el; };
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const svg = (d, size = 20, weight = 1.8) => new Safe(`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${weight}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`);
export const icon = {
  help: svg('<circle cx="12" cy="12" r="9.5"/><path d="M9.2 9.2a2.9 2.9 0 0 1 5.6 1c0 1.9-2.8 2.4-2.8 4"/><path d="M12 17.4v.1"/>'),
  bell: svg('<path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>'),
  user: svg('<circle cx="12" cy="7.5" r="4"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/>'),
  down: svg('<path d="M6 9l6 6 6-6"/>', 16),
  right: svg('<path d="M9 5l7 7-7 7"/>', 16),
  cross: svg('<path d="M5 5l14 14M19 5L5 19"/>', 14, 2.8),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>', 18),
  plus: svg('<path d="M12 5v14M5 12h14"/>', 16),
  feed: svg('<path d="M5 3h14v18l-3.5-2.2L12 21l-3.5-2.2L5 21z"/><path d="M9 8.5h6M9 12.5h6"/>', 22),
  mine: svg('<rect x="6" y="3.5" width="12" height="17" rx="1.8" transform="rotate(8 12 12)"/>', 22),
  chart: svg('<path d="M3.5 17.5l5.5-6 4 3.5 7.5-9"/><path d="M15.5 6h5v5"/>', 22),
  check: svg('<path d="M4.5 12.5l5 5L19.5 6"/>', 22),
  people: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.3a6.5 6.5 0 0 1 3.5 5.7"/>', 22),
  talk: svg('<path d="M4 4.5h16v11.5h-9l-5 4v-4H4z"/>', 22),
  tune: svg('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>', 22),
  tick: new Safe('<svg width="17" height="17" viewBox="0 0 20 18" fill="currentColor" aria-hidden="true"><path d="M0 8.2h5.4l3 5.5L14.6 0H20l-9.6 18H6z"/></svg>'),
};
// The mark is a V that is also a tick, on a yellow card.
const card = new Safe('<svg width="25" height="34" viewBox="0 0 25 34" aria-hidden="true"><rect x="1" y="1" width="23" height="32" rx="3" fill="#ffd21f" stroke="#0b1b33" stroke-width="2"/><path d="M4.3 15.8h4.9l2.5 4.9L16.5 9h4.7l-7.7 16.5H9.6z" fill="#0b1b33"/></svg>');
export const logo = (name) => h`<span class="logo">${card}<span>${name}</span></span>`;

// ---- server ---------------------------------------------------------------
const http = async (method, path, body) => {
  // Some web hosts only let GET and POST through, so the rest travel as a POST.
  const plain = method === 'GET' || method === 'POST';
  const r = await fetch(plain ? path : `${path}?as=${method}`, {
    method: plain ? method : 'POST', credentials: 'same-origin',
    headers: { 'x-requested-with': 'app', ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  return { status: r.status, data: await r.json().catch(() => ({ error: 'The server sent an answer that could not be read.' })) };
};
export const config = { transport: http, onSignedOut: () => {} };
export async function api(method, path, body) {
  let r;
  try { r = await config.transport(method, path, body); } catch { throw new Error('No connection to the server. Check your internet and try again.'); }
  if (r.status === 200) return r.data;
  if (r.status === 401 && path !== '/api/login') config.onSignedOut();
  throw Object.assign(new Error(r.data.error || 'Something went wrong. Try again.'), { status: r.status });
}

// ---- toasts ---------------------------------------------------------------
export function toast(message, { error = false, action, onAction } = {}) {
  const el = document.createElement('div');
  el.className = `toast${error ? ' err' : ''}`;
  paint(el, h`<span>${message}</span>${action && h`<button class="linkish">${action}</button>`}`);
  $('#toasts').append(el);
  const timer = setTimeout(() => el.remove(), action ? 9000 : 4500);
  if (action) $('button', el).onclick = () => { clearTimeout(timer); el.remove(); onAction(); };
}
export const oops = (e) => toast(e.message, { error: true });

// ---- dialogs --------------------------------------------------------------
export function dialog({ title, sub, body, wide, onOpen }) {
  const el = document.createElement('dialog');
  if (wide) el.className = 'wide';
  paint(el, h`<header><h2>${title}</h2>${sub && h`<p>${sub}</p>`}<button type="button" data-close aria-label="Close">${icon.close}</button></header><div class="body">${body}</div>`);
  document.body.append(el);
  const close = () => el.close();
  el.addEventListener('close', () => el.remove());
  // Close on a click that both starts and ends on the backdrop, so dragging out of a field is safe.
  let onBackdrop = false;
  el.addEventListener('pointerdown', (e) => { onBackdrop = e.target === el; });
  el.addEventListener('click', (e) => { if ((e.target === el && onBackdrop) || e.target.closest('[data-close]')) close(); });
  el.showModal();
  onOpen?.(el, close);
  return { el, close };
}

export function confirmDialog({ title, text, yes, danger = true }) {
  return new Promise((done) => {
    let answer = false;
    const { el } = dialog({
      title,
      body: h`<p class="muted">${text}</p><div class="rule"></div><div class="actions end"><button class="btn quiet" data-close>Cancel</button><button class="btn${danger ? ' danger' : ' hot'}" data-yes>${yes}</button></div>`,
      onOpen: (d, close) => { $('[data-yes]', d).onclick = () => { answer = true; close(); }; },
    });
    el.addEventListener('close', () => done(answer));
  });
}

// Runs an async submit, disables the button meanwhile and shows the error in the form.
export function onSubmit(form, run) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter || $('button[type=submit]', form), err = $('.formerr', form);
    if (err) err.textContent = '';
    if (btn) btn.disabled = true;
    try { await run(Object.fromEntries(new FormData(form))); } catch (x) { if (err) err.textContent = x.message; else oops(x); } finally { if (btn) btn.disabled = false; }
  });
}

export const passwordField = (label, name, auto) => h`<label class="field"><span class="label">${label}</span><span class="passwrap"><input class="input" type="password" name="${name}" autocomplete="${auto}" required${auto === 'new-password' ? h` minlength="8"` : ''}><button type="button" data-peek>Show</button></span></label>`;

// ---- menus ----------------------------------------------------------------
let openMenu = null;
export function closeMenu() { openMenu?.remove(); openMenu = null; }
// items: [label, action | path, 'danger'?] or null for a line, or ready-made HTML
export function menu(anchor, items) {
  const again = openMenu?.anchor === anchor;
  closeMenu();
  if (again) return null;
  const el = document.createElement('div');
  el.className = 'menu';
  el.anchor = anchor;
  paint(el, Array.isArray(items) ? items.filter((x) => x !== undefined && x !== false).map((x, i) => (x === null ? h`<hr>` : typeof x[1] === 'string' ? h`<a href="${x[1]}"${x[1].startsWith('/') ? '' : h` target="_blank" rel="noopener noreferrer"`}>${x[0]}</a>` : h`<button data-i="${i}" class="${x[2] || ''}">${x[0]}</button>`)) : items);
  const list = Array.isArray(items) ? items.filter((x) => x !== undefined && x !== false) : [];
  document.body.append(el);
  const a = anchor.getBoundingClientRect(), w = el.offsetWidth, ht = el.offsetHeight;
  const left = a.left + w > innerWidth - 12 ? Math.max(12, a.right - w) : a.left;
  const below = a.bottom + 6 + ht < innerHeight || a.top < ht;
  el.style.left = `${left + scrollX}px`;
  el.style.top = `${(below ? a.bottom + 6 : a.top - ht - 6) + scrollY}px`;
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    if (b || e.target.closest('a')) closeMenu();
    if (b) list[+b.dataset.i][1]();
  });
  el.addEventListener('keydown', (e) => {
    const all = $$('button, a', el), at = all.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { all[(at + 1) % all.length]?.focus(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { all[(at - 1 + all.length) % all.length]?.focus(); e.preventDefault(); }
  });
  openMenu = el;
  $('button, a', el)?.focus({ preventScroll: true });
  return el;
}
document.addEventListener('pointerdown', (e) => {
  if (openMenu && !openMenu.contains(e.target) && !openMenu.anchor.contains(e.target)) closeMenu();
  for (const m of $$('.multi.open')) if (!m.contains(e.target)) toggleMulti(m, false);
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (openMenu) { const a = openMenu.anchor; closeMenu(); a.focus(); }
  for (const m of $$('.multi.open')) { toggleMulti(m, false); $('button', m).focus(); }
});
document.addEventListener('click', (e) => {
  const peek = e.target.closest('[data-peek]');
  if (peek) {
    const input = peek.previousElementSibling, show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    peek.textContent = show ? 'Hide' : 'Show';
  }
  const opener = e.target.closest('.multi > button');
  if (opener) toggleMulti(opener.parentElement);
});

// ---- choose several -------------------------------------------------------
function toggleMulti(el, on = !el.classList.contains('open')) {
  el.classList.toggle('open', on);
  $('button', el).setAttribute('aria-expanded', on);
}
export function multi(name, all, options, chosen) {
  const list = [...new Set([...options, ...chosen])];
  return h`<div class="multi" data-name="${name}" data-all="${all}"><button type="button" aria-expanded="false"><span>${chosen.length ? chosen.join(', ') : all}</span>${icon.down}</button><div class="pop">${list.length ? list.map((o) => h`<label><input type="checkbox" value="${o}"${chosen.includes(o) ? h` checked` : ''}>${o}</label>`) : h`<div class="none">Nothing to choose until bets are published.</div>`}</div></div>`;
}
export function multiValue(root, name) {
  const el = $(`.multi[data-name="${name}"]`, root);
  const v = $$('input:checked', el).map((i) => i.value);
  $('button span', el).textContent = v.length ? v.join(', ') : el.dataset.all;
  return v;
}

export const options = (list, chosen) => list.map(([v, label]) => h`<option value="${v}"${String(v) === String(chosen) ? h` selected` : ''}>${label}</option>`);

export function pager(page, pages) {
  return pages > 1 && h`<div class="pager"><button class="btn quiet small" data-page="${page - 1}"${page <= 1 ? h` disabled` : ''}>‹ Previous</button><span>Page ${page} of ${pages}</span><button class="btn quiet small" data-page="${page + 1}"${page >= pages ? h` disabled` : ''}>Next ›</button></div>`;
}

export async function copyText(input) {
  try { await navigator.clipboard.writeText(input.value); toast('Link copied'); } catch { input.select(); toast('Press Ctrl+C to copy the marked link'); }
}
// Plain text with optional [label](/page or https://…) links.
export function rich(text) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(/\[([^\]]+)\]\((\/[\w/-]*|https:\/\/[^\s)]+)\)/g)) {
    out.push(text.slice(at, m.index), h`<a href="${m[2]}"${m[2][0] === '/' ? '' : h` target="_blank" rel="noopener noreferrer"`}>${m[1]}</a>`);
    at = m.index + m[0].length;
  }
  return [...out, text.slice(at)];
}
export const contactLink = (c) => (/^https:\/\//.test(c) ? h`<a href="${c}" target="_blank" rel="noopener noreferrer">${c.replace(/^https:\/\//, '')}</a>` : /^[^\s@]+@[^\s@]+$/.test(c) ? h`<a href="mailto:${c}">${c}</a>` : c);
