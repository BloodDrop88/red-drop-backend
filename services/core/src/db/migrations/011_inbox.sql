-- The website's list of notifications (the bell). Every message the backend sends a user lands here, whether or not
-- they linked Telegram, so nothing is missed by someone who only uses the website. The Telegram outbox stays separate.
CREATE TABLE core.inbox (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
    -- One of the template names in api.md; the website owns its own texts.
    template TEXT NOT NULL,
    params JSONB NOT NULL DEFAULT '{}',
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX inbox_user_idx ON core.inbox (user_id, created_at DESC);
CREATE INDEX inbox_unread_idx ON core.inbox (user_id) WHERE read_at IS NULL;
