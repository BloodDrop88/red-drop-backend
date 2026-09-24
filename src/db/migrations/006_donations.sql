create table donations (
    id                  uuid primary key default gen_random_uuid(),
    request_match_id    uuid references request_matches(id),
    donor_user_id       uuid not null references users(id),
    organization_id     uuid not null references organizations(id),
    donation_date       date not null default current_date,
    units_donated       integer not null default 1,
    notes               text,
    created_at          timestamptz not null default now()
);
-- On insert: application logic should update donor_profiles.last_donation_date
-- and increment donor_profiles.num_donations, in a service function rather
-- than a DB trigger (see CLAUDE.md Section 5). Not implemented at this
-- milestone — schema/scaffold only.
