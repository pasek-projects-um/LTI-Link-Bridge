-- Capture the complete outgoing query as ordered [name,value] pairs.
-- Pairs preserve duplicate preexisting query fields and the exact names actually sent.
-- Old historical launches have no reconstructable outbound snapshot.
ALTER TABLE launches ADD COLUMN outbound_query_json TEXT;
CREATE INDEX IF NOT EXISTS idx_launches_pending_redirect
  ON launches(redirect_status,event_time);
