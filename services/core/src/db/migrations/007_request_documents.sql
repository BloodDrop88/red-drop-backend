-- The hospital document attached to a request (domain-rules.md: needed from anyone who is not active staff).
-- The file itself is on Cloudinary as a private asset; this row only says where it is.
CREATE TABLE core.request_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id UUID NOT NULL UNIQUE REFERENCES core.blood_requests (id) ON DELETE CASCADE,
    storage_key TEXT NOT NULL,
    format TEXT NOT NULL CHECK (format IN ('jpg', 'png', 'pdf')),
    mime TEXT NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'application/pdf')),
    original_name TEXT NOT NULL,
    size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
    uploaded_by UUID REFERENCES identity.users (id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
