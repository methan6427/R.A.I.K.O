-- One-time codes a PC shows as a QR code so a signed-in phone can claim it.
-- Only a hash of the code is stored; a code works once and expires.
CREATE TABLE IF NOT EXISTS agent_claim_codes (
  id BIGSERIAL PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents (id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  used_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS agent_claim_codes_agent_idx ON agent_claim_codes (agent_id);
