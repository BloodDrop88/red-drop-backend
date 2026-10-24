-- One Telegram chat per account and one account per chat.
-- In a private chat the chat id is also the Telegram user id, which is how the bot's button taps are checked.
CREATE TABLE core.telegram_links (
    user_id UUID PRIMARY KEY REFERENCES identity.users (id) ON DELETE CASCADE,
    chat_id BIGINT NOT NULL UNIQUE,
    username TEXT,
    -- Set to false when Telegram says the user blocked the bot.
    active BOOLEAN NOT NULL DEFAULT true,
    linked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Short-lived, one-time tokens behind the t.me/<bot>?start=<token> deep link.
CREATE TABLE core.telegram_link_tokens (
    token TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
