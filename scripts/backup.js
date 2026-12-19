'use strict';
/**
 * Create a consistent SQLite snapshot inside <DATA_DIR>/backups/ (VACUUM INTO).
 * Usage (local):  node scripts/backup.js
 * Usage (Fly):    fly ssh console -C "node /app/scripts/backup.js"
 * Then download:  fly ssh sftp get /data/backups/<file> ./backup.db
 */
const fs = require('node:fs');
const path = require('node:path');
const { db, DATA_DIR } = require('../lib/db');

const dir = path.join(DATA_DIR, 'backups');
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const file = path.join(dir, `study-${stamp}.db`);
db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
try {
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
} catch {}
console.log(file);
