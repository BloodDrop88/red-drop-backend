-- Deleting an account keeps the row, so hospitals' records (requests, donations) still point at it, but removes the
-- person: the core service sets the name to "Deleted user", replaces the contact and clears the password (api.md, DELETE /me).
-- Tokens of a deleted account are refused by both services.
ALTER TABLE identity.users ADD COLUMN deleted_at TIMESTAMPTZ;
