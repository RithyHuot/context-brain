import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { loadConfig } from '../config.js';
import * as schema from './schema.js';

const { Pool } = pg;

let _pool: pg.Pool | null = null;
let _db: ReturnType<typeof drizzle<typeof schema>> | null = null;

export function getDb(databaseUrl?: string) {
  if (_db) return _db;

  const url = databaseUrl ?? loadConfig().DATABASE_URL;

  _pool = new Pool({ connectionString: url });
  _db = drizzle(_pool, { schema });

  return _db;
}

export type Database = ReturnType<typeof getDb>;

export async function closeDb(): Promise<void> {
  if (_pool) {
    await _pool.end();
    _pool = null;
    _db = null;
  }
}

/** Reset singleton (for tests). */
export function resetDb(): void {
  _pool = null;
  _db = null;
}
