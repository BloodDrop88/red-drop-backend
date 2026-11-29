-- A new person logging in through the Telegram app can share their Telegram phone number in the bot; it becomes their
-- account's contact (Cambodian numbers only), so they skip the "Add your phone or email" step.
ALTER TABLE identity.telegram_logins ADD COLUMN phone TEXT;
