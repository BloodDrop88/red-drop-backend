CREATE TABLE core.donor_profiles (
    user_id UUID PRIMARY KEY REFERENCES identity.users (id) ON DELETE CASCADE,
    blood_type TEXT NOT NULL CHECK (blood_type IN ('A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-')),
    age INTEGER,
    weight_kg INTEGER,
    lat DOUBLE PRECISION,
    lng DOUBLE PRECISION,
    location_label TEXT,
    available BOOLEAN NOT NULL DEFAULT true,
    last_donation_date DATE,
    donations_count INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((lat IS NULL) = (lng IS NULL))
);

-- Matching looks up available donors by blood type.
CREATE INDEX donor_profiles_matching_idx ON core.donor_profiles (blood_type) WHERE available;