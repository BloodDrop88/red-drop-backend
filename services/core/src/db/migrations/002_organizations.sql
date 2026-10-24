CREATE TABLE core.organizations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('hospital', 'blood_bank', 'clinic')),
    address TEXT NOT NULL,
    phone TEXT,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'declined')),
    registered_by UUID REFERENCES identity.users (id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One organization per name, whatever the capitalisation.
CREATE UNIQUE INDEX organizations_name_key ON core.organizations (lower(name));

-- A pending row is a join request; an active row is a staff member.
CREATE TABLE core.org_memberships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES core.organizations (id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('org_admin', 'staff')),
    title TEXT,
    staff_id TEXT,
    phone TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'declined', 'left')),
    decided_by UUID REFERENCES identity.users (id) ON DELETE SET NULL,
    decided_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (org_id, user_id)
);

-- The /me shape has a single membership, so a user has at most one pending or active one.
CREATE UNIQUE INDEX org_memberships_one_current ON core.org_memberships (user_id)
    WHERE status IN ('pending', 'active');
