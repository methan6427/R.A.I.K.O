-- API keys for agent-to-backend authentication
CREATE TABLE IF NOT EXISTS auth_keys (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  api_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS auth_keys_api_key_idx ON auth_keys (api_key);
CREATE INDEX IF NOT EXISTS auth_keys_user_id_idx ON auth_keys (user_id);
CREATE INDEX IF NOT EXISTS auth_keys_revoked_at_idx ON auth_keys (revoked_at) WHERE revoked_at IS NULL;
