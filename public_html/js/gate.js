// Everything a visitor sees before they are signed in and approved.
import { h, paint, $, api, dialog, onSubmit, passwordField, contactLink, logo } from './ui.js';

const stuck = (s) => s.contact && h`<p>Stuck? Write to ${contactLink(s.contact)}.</p>`;
const mail = (v = '') => h`<label class="field"><span class="label">Email</span><input class="input" type="email" name="email" autocomplete="username" value="${v}" required></label>`;
// Pitch markings with the mark held up in front of them.
const poster = h`<div class="poster" aria-hidden="true"><svg viewBox="0 0 600 600"><g class="pitch" fill="none" stroke="#fff" stroke-width="9"><path d="M300-600v1800"/><circle cx="300" cy="300" r="268"/></g><g transform="rotate(8 300 300)"><rect x="176" y="126" width="248" height="348" rx="24" fill="#ffd21f" stroke="#0b1b33" stroke-width="12"/><path d="M200 288h58l31 60 62-140h58l-91 200h-49z" fill="#0b1b33"/></g></svg></div>`;
const single = (settings, body) => h`<main class="gate one"><div class="in"><h1>${logo(settings.siteName)}</h1>${body}</div></main>`;

export function landing(root, { settings, setSession }) {
  const canJoin = settings.signup !== 'closed';
  paint(root, h`<main class="gate"><div class="in"><h1>${logo(settings.siteName)}</h1><p class="lead">${settings.tagline}</p>
    <form data-login>${mail()}${passwordField('Password', 'password', 'current-password')}<p class="formerr" role="alert"></p><button class="btn hot" type="submit">Log in</button></form>
    <div class="row">${canJoin && h`<button class="btn" data-join>Create an account</button>`}<button class="linkish" data-forgot>Forgot your password?</button></div>
    <div class="foot"><p>${canJoin ? 'New accounts open once we have approved them.' : 'Access is by invitation only.'}</p>${stuck(settings)}</div></div>${poster}</main>`);
  const join = () => dialog({
    title: 'Create an account',
    body: h`<form><label class="field"><span class="label">Name</span><input class="input" name="name" autocomplete="name" maxlength="80" required></label>${mail()}${passwordField('Password (at least 8 characters)', 'password', 'new-password')}<p class="formerr" role="alert"></p><div class="actions"><button type="button" class="linkish push" data-have>Already have an account?</button><button class="btn hot" type="submit">Sign up</button></div></form>`,
    onOpen: (el, close) => {
      onSubmit($('form', el), async (v) => { const s = await api('POST', '/api/signup', v); close(); setSession(s, true); });
      $('[data-have]', el).onclick = () => { close(); $('[name=email]', root).focus(); };
    },
  });
  const forgot = () => dialog({
    title: 'Forgot your password?',
    body: h`<form><p class="muted">Enter your email and we are told that you need a new password. You then get a personal link from us to choose one.</p><div class="rule"></div>${mail()}<p class="formerr" role="alert"></p><div class="actions end"><button type="button" class="btn quiet" data-close>Cancel</button><button class="btn hot" type="submit">Ask for a link</button></div></form>`,
    onOpen: (el) => onSubmit($('form', el), async (v) => {
      await api('POST', '/api/forgot', v);
      paint($('.body', el), h`<p>If there is an account with that email, we now know you need a new password. You get the link from us directly.</p><div class="rule"></div><div class="actions end"><button class="btn" data-close>Close</button></div>`);
    }),
  });
  onSubmit($('[data-login]', root), async (v) => setSession(await api('POST', '/api/login', v), true));
  if (canJoin) $('[data-join]', root).onclick = join;
  $('[data-forgot]', root).onclick = forgot;
}

export function waiting(root, { me, settings, logout, refresh }) {
  paint(root, single(settings, h`<p class="lead">Thanks, ${me.name}. Your account is waiting for approval. The feed opens here as soon as we have let you in.</p><div class="row"><button class="btn hot" data-again>Check again</button><button class="btn" data-out>Log out</button></div><div class="foot">${stuck(settings)}</div>`));
  $('[data-again]', root).onclick = refresh;
  $('[data-out]', root).onclick = logout;
}

export function setPassword(root, { settings, setSession, query }) {
  paint(root, single(settings, h`<section class="panel"><header><h2>Choose your password</h2></header><div class="body"><form>${passwordField('New password (at least 8 characters)', 'password', 'new-password')}<p class="formerr" role="alert"></p><button class="btn hot" type="submit">Save and log in</button></form></div></section>`));
  onSubmit($('form', root), async (v) => setSession(await api('POST', '/api/set-password', { ...v, token: query.get('token') || '' }), true));
}

export function setup(root, { settings, setSession, query }) {
  paint(root, single(settings, h`<section class="panel"><header><h2>Set up your site</h2><p>This makes you the admin. It is only asked once.</p></header><div class="body"><form>
    <label class="field"><span class="label">Setup code</span><input class="input" name="code" autocomplete="off" value="${query.get('code') || ''}" required><span class="hint">The setup_code in app/config.php on your web host.</span></label>
    <label class="field"><span class="label">Site name</span><input class="input" name="siteName" maxlength="40" value="${settings.siteName}" required><span class="hint">Shown to your stakers. You can change it later.</span></label>
    <label class="field"><span class="label">Your name</span><input class="input" name="name" autocomplete="name" maxlength="80" required></label>${mail()}${passwordField('Password (at least 8 characters)', 'password', 'new-password')}
    <p class="formerr" role="alert"></p><button class="btn hot" type="submit">Create admin account</button></form></div></section>`));
  onSubmit($('form', root), async (v) => setSession(await api('POST', '/api/setup', v), true));
}
