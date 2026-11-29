-- Accounts made with Google, Facebook or Telegram have no password until the user sets one.
ALTER TABLE identity.users ALTER COLUMN password_hash DROP NOT NULL;

-- Which outside accounts can log in to which Red Drop account.
-- One Google, Facebook or Telegram account belongs to one Red Drop account, and an account has at most one of each.
CREATE TABLE identity.user_identities (
    provider TEXT NOT NULL CHECK (provider IN ('google', 'facebook', 'telegram')),
    -- Google's `sub`, Facebook's user id, or the Telegram user id (digits, as text).
    provider_user_id TEXT NOT NULL,
    user_id UUID NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (provider, provider_user_id),
    UNIQUE (user_id, provider)
);
