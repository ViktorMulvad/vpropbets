// Lets the tests call the PHP rules directly, and start the site on PHP's own small web server.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOW } from './example.js';

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
export const SHEET = at('../public_html/app/spread.csv.php');
const ask = (...args) => {
  const r = spawnSync('php', [at('./call.php')], { input: JSON.stringify(args), encoding: 'utf8', maxBuffer: 1e8 });
  if (r.status !== 0) throw new Error(r.stdout + r.stderr);
  return JSON.parse(r.stdout);
};
export const php = (name, ...args) => ask(name, args);

// TEST_DB is a MySQL server where the user may create databases named vpb_…, as user:password@host:port.
export async function bootPhp(t, { sheet = '', ...extra } = {}) {
  const [, user, password, host] = /^([^:]*):(.*)@([^@]+)$/.exec(process.env.TEST_DB);
  const dir = mkdtempSync(join(tmpdir(), 'vpropbets-')), name = `vpb_test_${process.pid}_${Math.random().toString(36).slice(2)}`;
  const db = { db_host: host, db_name: name, db_user: user, db_password: password };
  const file = (n) => join(dir, n);
  ask('database', [db, true]);
  writeFileSync(file('sheet.php'), sheet);
  const clock = { get now() { return this.at; }, set now(v) { this.at = v; writeFileSync(file('clock'), String(v)); } };
  clock.now = NOW;
  let port, child, log = '';
  const stop = () => new Promise((r) => { if (!child || child.exitCode !== null || child.signalCode) return r(); child.once('exit', r); child.kill(); return undefined; });
  const start = async (more = {}) => {
    writeFileSync(file('config.json'), JSON.stringify({ ...db, history: file('sheet.php'), ...extra, ...more }));
    port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
    child = spawn('php', ['-d', 'post_max_size=30M', '-S', `127.0.0.1:${port}`, '-t', at('../public_html'), at('./router.php')], { env: { ...process.env, TEST_DIR: dir, PHP_CLI_SERVER_WORKERS: '4' }, detached: true });
    child.stderr.on('data', (d) => { log += d; });
    child.kill = () => { try { process.kill(-child.pid); } catch { /* gone */ } };
    for (let i = 0; ; i++) {
      try { await fetch(`http://127.0.0.1:${port}/styles.css`); break; } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 30)); }
    }
  };
  t.after(async () => {
    await stop();
    ask('database', [db, false]);
    rmSync(dir, { recursive: true });
    const wrong = log.split('\n').filter((l) => /vpropbets: .*(Error|Exception)|PHP (Warning|Notice|Deprecated|Fatal)/.test(l) && !/Access denied|Unknown database|Connection refused/.test(l));
    if (wrong.length) throw new Error(`The server log has problems:\n${wrong.join('\n')}`);
  });
  await start();
  return { clock, port: () => port, stop, restart: async (more) => { await stop(); await start(more); } };
}
