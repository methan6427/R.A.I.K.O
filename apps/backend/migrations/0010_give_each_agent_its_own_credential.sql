-- Each PC signs in with its own secret, created by the server when the PC enrolls.
-- Only a SHA-256 hash is stored. Rows without one are from before and cannot connect.
ALTER TABLE agents ADD COLUMN IF NOT EXISTS credential_hash TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS agents_credential_hash_idx ON agents (credential_hash);
