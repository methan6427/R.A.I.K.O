-- Add authentication columns to users table
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS password_hash TEXT,
  ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE;

-- Bootstrap user (operator-admin) is pre-verified and admin
UPDATE users SET is_admin = TRUE, email_verified = TRUE WHERE id = 'operator-admin';

CREATE INDEX IF NOT EXISTS users_email_idx ON users (email);
CREATE INDEX IF NOT EXISTS users_is_admin_idx ON users (is_admin);
