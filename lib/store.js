// Documents in memory, written through to one SQLite file. Reads are instant and
// every write is on disk before the request is answered. Run one server per file.
import { DatabaseSync } from 'node:sqlite';

export function openStore(file) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (coll, id)) WITHOUT ROWID;`);
  const put = db.prepare('INSERT INTO docs (coll, id, json) VALUES (?, ?, ?) ON CONFLICT (coll, id) DO UPDATE SET json = excluded.json');
  const del = db.prepare('DELETE FROM docs WHERE coll = ? AND id = ?');
  const data = new Map();
  const coll = (c) => { if (!data.has(c)) data.set(c, new Map()); return data.get(c); };
  for (const r of db.prepare('SELECT coll, id, json FROM docs').iterate()) coll(r.coll).set(r.id, JSON.parse(r.json));

  let undo = null;
  const remember = (c, id) => undo?.push([c, id, coll(c).get(id)]);
  return {
    list: (c) => [...coll(c).values()],
    get: (c, id) => coll(c).get(id),
    put(c, doc) { put.run(c, doc.id, JSON.stringify(doc)); remember(c, doc.id); coll(c).set(doc.id, doc); },
    del(c, id) { del.run(c, id); remember(c, id); coll(c).delete(id); },
    tx(fn) {
      db.exec('BEGIN'); undo = [];
      try {
        const out = fn();
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        for (const [c, id, old] of undo.reverse()) if (old) coll(c).set(id, old); else coll(c).delete(id);
        throw e;
      } finally { undo = null; }
    },
    close: () => db.close(),
  };
}
