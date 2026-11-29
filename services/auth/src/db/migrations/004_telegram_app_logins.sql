-- "Continue with Telegram" through the Telegram app: the website shows t.me/<bot>?start=login_<start_token>, the person
-- taps Start and then "Yes, log me in" in the bot, and the website (which holds poll_secret) is logged in.
-- `code` is shown on the website and in the bot, so a login link sent by someone else is noticed (api.md).
CREATE TABLE identity.telegram_logins (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    start_token TEXT NOT NULL UNIQUE,
    -- SHA-256 of the secret only the website that started the login holds.
    poll_secret_hash TEXT NOT NULL,
    code TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'asked', 'approved', 'declined', 'used')),
    -- Who tapped Start: the Telegram user id (in a private chat it is also the chat id), username and name.
    telegram_user_id TEXT,
    username TEXT,
    first_name TEXT,
    last_name TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
