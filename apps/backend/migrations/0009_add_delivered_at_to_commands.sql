-- When the agent confirmed it has the command. A pending command without this may
-- still have to be sent again after the agent reconnects.
ALTER TABLE commands ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ;

-- Commands from before this column were sent once and must never be sent again.
UPDATE commands SET delivered_at = created_at WHERE delivered_at IS NULL;

CREATE INDEX IF NOT EXISTS commands_target_status_idx ON commands (target_agent_id, status);
