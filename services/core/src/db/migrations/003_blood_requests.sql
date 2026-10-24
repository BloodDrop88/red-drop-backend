-- Great-circle distance in km (Haversine). STRICT returns NULL when the viewer has no location.
CREATE FUNCTION core.distance_km(lat1 DOUBLE PRECISION, lng1 DOUBLE PRECISION, lat2 DOUBLE PRECISION, lng2 DOUBLE PRECISION)
RETURNS DOUBLE PRECISION
LANGUAGE sql IMMUTABLE STRICT
AS $$
    SELECT 6371 * 2 * asin(sqrt(
        power(sin(radians(lat2 - lat1) / 2), 2)
        + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)
    ))
$$;

CREATE TABLE core.blood_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id UUID NOT NULL REFERENCES identity.users (id),
    -- Set when the request was posted by an active member of an organization.
    owner_org_id UUID REFERENCES core.organizations (id),
    hospital_org_id UUID NOT NULL REFERENCES core.organizations (id),
    blood_type TEXT NOT NULL CHECK (blood_type IN ('A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-')),
    urgency TEXT NOT NULL CHECK (urgency IN ('normal', 'urgent', 'critical')),
    units_needed INTEGER NOT NULL CHECK (units_needed BETWEEN 1 AND 20),
    notes TEXT,
    status TEXT NOT NULL
        CHECK (status IN ('pending', 'verified', 'responding', 'fulfilled', 'rejected', 'cancelled', 'expired')),
    reject_reason TEXT,
    -- For a closed request: the status it had when it closed, so the timeline can show where it stopped.
    reached_stage TEXT CHECK (reached_stage IN ('pending', 'verified', 'responding')),
    stale BOOLEAN NOT NULL DEFAULT false,
    -- Set when the request is verified: the deadline clock starts then, not while an admin is reviewing.
    expires_at TIMESTAMPTZ,
    verified_at TIMESTAMPTZ,
    verified_by UUID REFERENCES identity.users (id),
    closed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (status = 'pending' OR status = 'rejected' OR expires_at IS NOT NULL)
);

CREATE INDEX blood_requests_status_created_idx ON core.blood_requests (status, created_at);
CREATE INDEX blood_requests_owner_user_idx ON core.blood_requests (owner_user_id);
CREATE INDEX blood_requests_owner_org_idx ON core.blood_requests (owner_org_id);
