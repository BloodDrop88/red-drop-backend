-- How often the requester answered "Not yet" for this donor. The jobs use it to tell a donor who did not come
-- (the requester said Not yet) from a requester who never answered (an admin decides; the request goes stale).
ALTER TABLE core.blood_responses ADD COLUMN not_yet_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE core.blood_responses ADD COLUMN last_not_yet_at TIMESTAMPTZ;

-- The every-minute jobs look up open requests past their deadline and awaiting responses by age.
CREATE INDEX blood_requests_open_expiry_idx ON core.blood_requests (expires_at)
    WHERE status IN ('verified', 'responding');
CREATE INDEX blood_responses_awaiting_idx ON core.blood_responses (responded_at)
    WHERE status = 'awaiting';
