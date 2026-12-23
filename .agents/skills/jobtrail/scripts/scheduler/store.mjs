import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../core.mjs';

export function store(directory, write, fn) {
  const db = openStore(DatabaseSync, directory, write);
  try { return fn(db); }
  finally { db?.close(); }
}
