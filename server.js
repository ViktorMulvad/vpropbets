import http from 'node:http';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi } from './lib/api.js';
import { openStore } from './lib/store.js';
import { auth } from './lib/auth.js';
import { telegram } from './lib/telegram.js';

const zip = promisify(gzip);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const SECURITY = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex',
};

export function createServer({ file, setupCode, siteUrl = '', trustProxy = false, telegram: tg = {}, now } = {}) {
  mkdirSync(dirname(resolve(file)), { recursive: true });
  const store = openStore(file);
  const api = createApi({ store, auth, setupCode, now, notify: telegram({ ...tg, siteUrl }) });

  async function readBody(req, max) {
    if (req.method === 'GET') return {};
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > max) return null;
      chunks.push(c);
    }
    try { return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; } catch { return null; }
  }

  async function send(req, res, status, headers, body) {
    const big = body.length > 1400 && !/woff2/.test(headers['content-type']) && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    const out = big ? await zip(body) : body;
    res.writeHead(status, { ...SECURITY, ...headers, vary: 'accept-encoding', 'content-length': out.length, ...(big && { 'content-encoding': 'gzip' }) });
    res.end(req.method === 'HEAD' ? undefined : out);
  }
  const json = (req, res, status, data, headers = {}) => send(req, res, status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers }, Buffer.from(JSON.stringify(data)));

  async function serveApi(req, res, path) {
    // Browsers do not send this header across sites without permission, so other sites cannot post here.
    if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'app') return json(req, res, 403, { error: 'Bad request.' });
    const body = await readBody(req, path === '/api/admin/history' ? 2e7 : 1e6); // a sheet with years of bets is large
    if (body === null) return json(req, res, 400, { error: 'Bad request.' });
    const forwarded = trustProxy && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
    const secure = siteUrl.startsWith('https:') || (trustProxy && req.headers['x-forwarded-proto'] === 'https');
    const token = /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
    const out = await api.handle({ method: req.method, path, body, token, ip: forwarded || req.socket.remoteAddress });
    const headers = {};
    if (out.session !== undefined) {
      const s = out.session;
      headers['set-cookie'] = `sid=${s ? s.token : ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${s ? s.maxAge : 0}${secure ? '; Secure' : ''}`;
    }
    return json(req, res, out.status, out.data, headers);
  }

  async function serveFile(req, res, path) {
    const file = resolve(join(ROOT, decodeURIComponent(path)));
    const type = TYPES[extname(file)];
    if (type && file.startsWith(ROOT + sep)) {
      try {
        const cache = extname(file) === '.woff2' ? 'public, max-age=31536000, immutable' : 'no-cache';
        return await send(req, res, 200, { 'content-type': type, 'cache-control': cache }, await readFile(file));
      } catch (e) { if (e.code !== 'ENOENT') throw e; }
      return send(req, res, 404, { 'content-type': 'text/plain' }, Buffer.from('Not found'));
    }
    return send(req, res, 200, { 'content-type': TYPES['.html'], 'cache-control': 'no-cache' }, await readFile(join(ROOT, 'index.html')));
  }

  const server = http.createServer(async (req, res) => {
    try {
      const path = new URL(req.url, 'http://x').pathname;
      if (path === '/healthz') return await send(req, res, 200, { 'content-type': 'text/plain' }, Buffer.from('ok'));
      if (path.startsWith('/api/')) return await serveApi(req, res, path);
      if (req.method !== 'GET' && req.method !== 'HEAD') return await send(req, res, 405, { 'content-type': 'text/plain' }, Buffer.from('Not allowed'));
      return await serveFile(req, res, path);
    } catch (e) {
      if (e instanceof URIError || e.code === 'ERR_INVALID_URL') { res.writeHead(400); return res.end(); }
      console.error(e);
      if (!res.headersSent) await json(req, res, 500, { error: 'Something went wrong on the server. Try again.' });
      else res.destroy();
    }
  });
  server.on('close', () => store.close());
  return { server, api };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const env = process.env;
  const port = Number(env.PORT || 3000);
  const siteUrl = (env.SITE_URL || '').replace(/\/$/, '');
  const setupCode = env.SETUP_CODE || auth.token(6);
  const { server, api } = createServer({
    file: env.DB_FILE || 'data/vpropbets.db', setupCode, siteUrl, trustProxy: env.TRUST_PROXY === '1',
    telegram: { token: env.TELEGRAM_BOT_TOKEN, chat: env.TELEGRAM_CHAT_ID },
  });
  // A sheet in history/ is read in the first time. After that it is looked after under Results.
  const dir = join(ROOT, '../history');
  let sheet;
  try { sheet = readdirSync(dir).find((f) => f.endsWith('.csv')); } catch { /* no such folder */ }
  if (sheet) {
    const done = api.firstHistory('', () => readFileSync(join(dir, sheet), 'utf8'));
    if (done) console.log(done.error ? `history/${sheet} was not read in. ${done.error}` : `Read in ${done.count} earlier bets from history/${sheet}`);
  }
  server.listen(port, () => {
    const url = siteUrl || `http://localhost:${port}`;
    console.log(`Running on ${url}`);
    if (api.needsSetup()) console.log(`\nCreate your admin account: ${url}/setup\nSetup code: ${setupCode}\n`);
    if (env.RESET_ADMIN) {
      const path = api.passwordLink(env.RESET_ADMIN);
      console.log(path ? `New password link for ${env.RESET_ADMIN}: ${url}${path}` : `No account with the email ${env.RESET_ADMIN}`);
    }
  });
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { server.close(() => process.exit(0)); server.closeIdleConnections(); setTimeout(() => process.exit(0), 3000).unref(); });
}
