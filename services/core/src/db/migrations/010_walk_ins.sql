-- Blood banks and walk-in donations (domain-rules.md, Walk-in donation).
-- hours: seven entries, Sunday to Saturday, each ["07:00", "17:00"] in Cambodia time or null when closed. Null when not known.
-- org_id is null for a bank that is only listed, with directions.
CREATE TABLE core.blood_banks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID REFERENCES core.organizations (id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    address TEXT NOT NULL,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    hours JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX blood_banks_name_key ON core.blood_banks (lower(name));
CREATE INDEX blood_banks_org_idx ON core.blood_banks (org_id);

CREATE TABLE core.walk_ins (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    donor_user_id UUID NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
    blood_bank_id UUID NOT NULL REFERENCES core.blood_banks (id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'going'
        CHECK (status IN ('going', 'here', 'donated', 'ineligible', 'noshow', 'expired', 'cancelled')),
    going_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    arrived_at TIMESTAMPTZ,
    resolved_at TIMESTAMPTZ,
    resolved_by UUID REFERENCES identity.users (id) ON DELETE SET NULL,
    -- The end of the current 24-hour window: to arrive, then for staff to decide.
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A donor has one walk-in under way at a time.
CREATE UNIQUE INDEX walk_ins_one_active ON core.walk_ins (donor_user_id) WHERE status IN ('going', 'here');
CREATE INDEX walk_ins_bank_idx ON core.walk_ins (blood_bank_id, status);
CREATE INDEX walk_ins_expiry_idx ON core.walk_ins (expires_at) WHERE status IN ('going', 'here');

-- A notification with this set edits an earlier Telegram message instead of sending a new one
-- ("Handled by ..." on the staff message, once the first tap has decided).
ALTER TABLE core.notifications ADD COLUMN edit_message_id BIGINT;
