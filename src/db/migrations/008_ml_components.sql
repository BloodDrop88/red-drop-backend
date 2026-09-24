create table ml_predictions (
    id                     uuid primary key default gen_random_uuid(),
    donor_user_id          uuid not null references users(id) on delete cascade,
    predicted_availability boolean not null,
    probability_score      numeric(5,4) not null,
    model_version          text not null,
    predicted_at           timestamptz not null default now()
);
-- Written whenever the backend calls red-drop-ml's donor-availability endpoint.
-- donor_profiles.availability_score should be kept in sync with the latest row
-- here. Not implemented at this milestone — the ML client is next-phase work.

create type risk_level as enum ('low', 'medium', 'high', 'critical');

create table shortage_risk_indicators (
    id                     uuid primary key default gen_random_uuid(),
    organization_id        uuid references organizations(id),
    blood_group            blood_group_type not null,
    risk_level             risk_level not null,
    contributing_factors   jsonb not null default '{}',
    computed_at            timestamptz not null default now()
);
-- Rule-based indicator, computed by a scheduled job in this repo (see
-- CLAUDE.md Section 7), not by red-drop-ml. Job not implemented yet.
