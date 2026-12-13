#!/usr/bin/env node
/**
 * One-off database maintenance. Run with the server STOPPED:
 *   node scripts/db-maintenance.js
 * Folds the write-ahead log back into picks.db, removes dead outcomes, and compacts the file.
 */
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const file = process.env.DB_PATH || path.join(process.cwd(), 'picks.db');
const mb = (n) => (n / 1048576).toFixed(0) + ' MB';
const size = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };

console.log(`Database: ${file}`);
console.log(`Before:   db ${mb(size(file))}, wal ${mb(size(file + '-wal'))}`);

const db = new Database(file);
db.pragma('busy_timeout = 10000');
let t = Date.now();

const cp = db.pragma('wal_checkpoint(TRUNCATE)')[0];
console.log(`Checkpoint: busy=${cp.busy} log=${cp.log} checkpointed=${cp.checkpointed} (${Date.now() - t} ms)`);
if (cp.busy) { console.error('Another process is still using the database. Stop the server and run again.'); process.exit(1); }

t = Date.now();
const dead = db.prepare(`DELETE FROM outcomes WHERE isActive = 0`).run().changes;
const oldGames = db.prepare(`DELETE FROM games WHERE startTime < ?`).run(Date.now() - 7 * 86400000).changes;
console.log(`Pruned ${dead} dead outcomes and ${oldGames} games older than 7 days (${Date.now() - t} ms)`);

t = Date.now();
db.pragma('journal_size_limit = 67108864');
db.exec('VACUUM');
console.log(`VACUUM done (${Date.now() - t} ms)`);
db.pragma('wal_checkpoint(TRUNCATE)');
const counts = {
  games: db.prepare('SELECT COUNT(*) c FROM games').get().c,
  outcomes: db.prepare('SELECT COUNT(*) c FROM outcomes').get().c,
  picks: db.prepare('SELECT COUNT(*) c FROM picks').get().c,
  slips: db.prepare('SELECT COUNT(*) c FROM slips').get().c,
};
db.close();
console.log(`After:    db ${mb(size(file))}, wal ${mb(size(file + '-wal'))}`);
console.log(`Rows:     ${JSON.stringify(counts)}`);
