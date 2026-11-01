-- Registering an organization (domain-rules.md, Organizations and membership): a platform admin decides.
ALTER TABLE core.organizations ADD COLUMN decline_reason TEXT;
ALTER TABLE core.organizations ADD COLUMN decided_by UUID REFERENCES identity.users (id) ON DELETE SET NULL;
ALTER TABLE core.organizations ADD COLUMN decided_at TIMESTAMPTZ;

-- A declined registration must not block a corrected one under the same name.
DROP INDEX core.organizations_name_key;
CREATE UNIQUE INDEX organizations_name_key ON core.organizations (lower(name)) WHERE status <> 'declined';

-- The registration letter or license. Like request_documents, the file is a private asset on Cloudinary.
CREATE TABLE core.organization_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL UNIQUE REFERENCES core.organizations (id) ON DELETE CASCADE,
    storage_key TEXT NOT NULL,
    format TEXT NOT NULL CHECK (format IN ('jpg', 'png', 'pdf')),
    mime TEXT NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'application/pdf')),
    original_name TEXT NOT NULL,
    size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
    uploaded_by UUID REFERENCES identity.users (id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The join requests an org admin reviews.
CREATE INDEX org_memberships_pending_idx ON core.org_memberships (org_id) WHERE status = 'pending';
