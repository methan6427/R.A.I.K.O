-- Link agents to the user who owns them
ALTER TABLE agents
  ADD COLUMN IF NOT EXISTS user_id TEXT REFERENCES users (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS agents_user_id_idx ON agents (user_id);
