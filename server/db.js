import Database from 'better-sqlite3';
import { existsSync } from 'fs';

const DB_PATH = process.env.DB_PATH || './hexfall.db';

let db;

export function openDb() {
  db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  createSchema();
  return db;
}

export function getDb() {
  return db;
}

function createSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS snapshots (
      tick     INTEGER PRIMARY KEY,
      state    TEXT NOT NULL,
      saved_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS players (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      faction    TEXT NOT NULL,
      last_seen  INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS events_log (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      tick       INTEGER NOT NULL,
      type       TEXT NOT NULL,
      data       TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_events_tick ON events_log(tick);
  `);
}

export function saveSnapshot(tick, state) {
  const stmt = db.prepare(`
    INSERT OR REPLACE INTO snapshots (tick, state, saved_at)
    VALUES (?, ?, ?)
  `);
  stmt.run(tick, JSON.stringify(state), Date.now());
  // Keep only last 5 snapshots
  db.prepare('DELETE FROM snapshots WHERE tick NOT IN (SELECT tick FROM snapshots ORDER BY tick DESC LIMIT 5)').run();
}

export function loadLatestSnapshot() {
  const row = db.prepare('SELECT tick, state FROM snapshots ORDER BY tick DESC LIMIT 1').get();
  if (!row) return null;
  try {
    return { tick: row.tick, state: JSON.parse(row.state) };
  } catch {
    return null;
  }
}

export function upsertPlayer(id, name, faction) {
  db.prepare(`
    INSERT INTO players (id, name, faction, last_seen) VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET last_seen=excluded.last_seen
  `).run(id, name, faction, Date.now());
}

export function touchPlayer(id) {
  db.prepare('UPDATE players SET last_seen=? WHERE id=?').run(Date.now(), id);
}

export function logEvent(tick, type, data) {
  try {
    db.prepare('INSERT INTO events_log (tick, type, data, created_at) VALUES (?, ?, ?, ?)')
      .run(tick, type, JSON.stringify(data), Date.now());
  } catch { /* non-critical */ }
}

export function getRecentEvents(limit = 50) {
  return db.prepare('SELECT tick, type, data FROM events_log ORDER BY id DESC LIMIT ?')
    .all(limit)
    .map(r => ({ tick: r.tick, type: r.type, ...JSON.parse(r.data) }));
}
