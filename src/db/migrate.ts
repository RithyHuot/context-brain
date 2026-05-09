import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { loadConfig } from '../config.js';

const { Pool } = pg;

async function runMigrations(): Promise<void> {
  const { DATABASE_URL: databaseUrl } = loadConfig();
  const pool = new Pool({ connectionString: databaseUrl });
  const db = drizzle(pool);

  console.log('Running database migrations...');

  try {
    await migrate(db, {
      migrationsFolder: new URL('./migrations', import.meta.url).pathname,
    });
    console.log('Migrations completed successfully.');
  } finally {
    await pool.end();
  }
}

runMigrations().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
