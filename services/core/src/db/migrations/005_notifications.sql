-- Outbox of Telegram messages. The backend only inserts rows; the bot claims them, sends them and reports back.
-- A message survives the bot being offline: it waits here until the bot is back.
CREATE TABLE core.notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES identity.users (id) ON DELETE CASCADE,
    chat_id BIGINT NOT NULL,
    -- One of the template names in api.md; the bot owns the texts.
    template TEXT NOT NULL,
    params JSONB NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    message_id BIGINT,
    claimed_at TIMESTAMPTZ,
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX notifications_waiting_idx ON core.notifications (created_at) WHERE status IN ('queued', 'sending');

-- Each donor is alerted once per request (domain-rules.md).
CREATE TABLE core.alert_log (
    request_id UUID NOT NULL REFERENCES core.blood_requests (id) ON DELETE CASCADE,
    donor_user_id UUID NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (request_id, donor_user_id)
);
