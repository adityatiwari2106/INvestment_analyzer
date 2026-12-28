import pg from 'pg';
const { Pool } = pg;
export const pool = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL }) : null;

export async function initializeDatabase() {
  if (!pool) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS assets (
    id SERIAL PRIMARY KEY, symbol TEXT NOT NULL, name TEXT NOT NULL, asset_type TEXT NOT NULL,
    units NUMERIC(18,6) NOT NULL DEFAULT 0, average_cost NUMERIC(18,6) NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'INR', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
    password_hash TEXT, google_subject TEXT UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS auth_sessions (
    id BIGSERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE, expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS price_history (
    id BIGSERIAL PRIMARY KEY, asset_id INTEGER REFERENCES assets(id) ON DELETE CASCADE,
    price NUMERIC(18,2) NOT NULL, recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS dividends (
    id BIGSERIAL PRIMARY KEY, asset_id INTEGER REFERENCES assets(id) ON DELETE CASCADE,
    amount NUMERIC(18,2) NOT NULL, received_on DATE NOT NULL DEFAULT CURRENT_DATE, note TEXT
  );
  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY, value TEXT NOT NULL
  );
  ALTER TABLE assets ALTER COLUMN average_cost TYPE NUMERIC(18,6);
  ALTER TABLE assets ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
  ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS google_subject TEXT;
  CREATE INDEX IF NOT EXISTS assets_user_id_idx ON assets(user_id);
  CREATE UNIQUE INDEX IF NOT EXISTS users_google_subject_idx ON users(google_subject);
  CREATE INDEX IF NOT EXISTS auth_sessions_user_id_idx ON auth_sessions(user_id);
  CREATE INDEX IF NOT EXISTS auth_sessions_expiry_idx ON auth_sessions(expires_at);`);
}
