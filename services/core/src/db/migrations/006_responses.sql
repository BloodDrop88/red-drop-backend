-- One donor's response to a request (domain-rules.md, Responses).
CREATE TABLE core.blood_responses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id UUID NOT NULL REFERENCES core.blood_requests (id) ON DELETE CASCADE,
    donor_user_id UUID NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'awaiting' CHECK (status IN ('awaiting', 'confirmed', 'withdrawn', 'noshow', 'void')),
    responded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    confirmed_at TIMESTAMPTZ,
    confirmed_by UUID REFERENCES identity.users (id),
    -- When the response stopped being awaiting (confirmed, withdrawn, no-show or void).
    closed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One active (awaiting or confirmed) response per donor per request.
CREATE UNIQUE INDEX blood_responses_one_active ON core.blood_responses (request_id, donor_user_id)
    WHERE status IN ('awaiting', 'confirmed');
CREATE INDEX blood_responses_request_idx ON core.blood_responses (request_id);
CREATE INDEX blood_responses_donor_idx ON core.blood_responses (donor_user_id);

-- Every outcome staff, requesters or admins decide. Feeds the staff Donations page.
CREATE TABLE core.donation_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID REFERENCES core.organizations (id),
    donor_user_id UUID NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('request', 'walkin')),
    source_id UUID NOT NULL,
    outcome TEXT NOT NULL CHECK (outcome IN ('donated', 'ineligible', 'noshow')),
    handled_by UUID REFERENCES identity.users (id),
    handled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX donation_log_org_idx ON core.donation_log (org_id, handled_at);

-- Messages that must wait (for example "Did you receive the blood?" two hours after a donor responds).
-- The bot only claims a message once send_after has passed.
ALTER TABLE core.notifications ADD COLUMN send_after TIMESTAMPTZ NOT NULL DEFAULT now();
DROP INDEX core.notifications_waiting_idx;
CREATE INDEX notifications_waiting_idx ON core.notifications (send_after) WHERE status IN ('queued', 'sending');

-- A waiting message that is no longer needed (for example the donation was confirmed on the website first).
ALTER TABLE core.notifications DROP CONSTRAINT notifications_status_check;
ALTER TABLE core.notifications ADD CONSTRAINT notifications_status_check
    CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'cancelled'));
