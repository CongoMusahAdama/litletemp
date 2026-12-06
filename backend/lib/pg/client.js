// Neon (Postgres) connection, shared by the whole server instance.
// Each collection is a table: (id text primary key, doc jsonb).
const { Pool } = require('pg');

let pool = null;
let ready = null;

function getPool() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      // Serverless: few connections per instance; Neon's pooler handles the rest.
      max: 4,
      idleTimeoutMillis: 20000,
      connectionTimeoutMillis: 10000,
    });
    pool.on('error', () => undefined);
  }
  return pool;
}

// Helper SQL function used by updates: set a value at a nested path, creating
// parent objects as needed.
const SETUP_SQL = `
CREATE OR REPLACE FUNCTION lt_set_deep(target jsonb, path text[], val jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE i int;
BEGIN
  IF target IS NULL OR jsonb_typeof(target) <> 'object' THEN target := '{}'::jsonb; END IF;
  IF array_length(path, 1) > 1 THEN
    FOR i IN 1..array_length(path, 1) - 1 LOOP
      IF target #> path[1:i] IS NULL OR jsonb_typeof(target #> path[1:i]) <> 'object' THEN
        target := jsonb_set(target, path[1:i], '{}'::jsonb, true);
      END IF;
    END LOOP;
  END IF;
  RETURN jsonb_set(target, path, val, true);
END $$;`;

function connect() {
  if (!ready) {
    ready = getPool().query(SETUP_SQL).catch((error) => {
      ready = null;
      throw error;
    });
  }
  return ready;
}

async function query(text, params) {
  await connect();
  return getPool().query(text, params);
}

async function withClient(fn) {
  await connect();
  const client = await getPool().connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

async function close() {
  if (pool) await pool.end();
  pool = null;
  ready = null;
}

module.exports = { query, connect, withClient, close, isReady: () => Boolean(ready) };
