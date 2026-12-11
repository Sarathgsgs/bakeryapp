import dotenv from 'dotenv';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import * as schema from './schema.ts';

dotenv.config({ path: ['.env.local', '.env'] });

declare global {
  var _postgresPool: Pool | undefined;
}

function shouldUseSsl(connectionString?: string): boolean {
  const explicit = process.env['SQL_SSL']?.toLowerCase();
  if (explicit === 'true' || explicit === '1') return true;
  if (explicit === 'false' || explicit === '0') return false;
  if (connectionString) {
    const isLocal = /@(localhost|127\.0\.0\.1|postgres|db)(:|\/)/i.test(connectionString);
    return !isLocal || /sslmode=require/i.test(connectionString);
  }
  return false;
}

function buildPoolConfig(): PoolConfig {
  const databaseUrl = process.env['DATABASE_URL']?.trim();
  if (databaseUrl) {
    return {
      connectionString: databaseUrl,
      ssl: shouldUseSsl(databaseUrl) ? { rejectUnauthorized: false } : false,
      max: 10,
      connectionTimeoutMillis: 15000,
    };
  }

  const port = process.env['SQL_PORT'] ? Number(process.env['SQL_PORT']) : undefined;
  return {
    host: process.env['SQL_HOST'],
    ...(port ? { port } : {}),
    user: process.env['SQL_USER'],
    password: process.env['SQL_PASSWORD'],
    database: process.env['SQL_DB_NAME'],
    ssl: shouldUseSsl() ? { rejectUnauthorized: false } : false,
    max: 10,
    connectionTimeoutMillis: 15000,
  };
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool(buildPoolConfig());

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

export const pool = createPool();
export const db = drizzle(pool, { schema });
