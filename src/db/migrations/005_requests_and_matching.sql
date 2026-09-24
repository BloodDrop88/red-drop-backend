create type urgency_type as enum ('critical', 'urgent', 'scheduled');
create type request_status as enum ('open', 'matching', 'fulfilled', 'expired', 'cancelled');

create table blood_requests (
    id                  uuid primary key default gen_random_uuid(),
    organization_id     uuid not null references organizations(id) on delete cascade,
    created_by_user_id  uuid not null references users(id),
    blood_group_needed  blood_group_type not null,
    units_needed        integer not null check (units_needed > 0),
    urgency             urgency_type not null default 'urgent',
    status              request_status not null default 'open',
    patient_info        text,
    latitude            numeric(9,6),
    longitude           numeric(9,6),
    needed_by           timestamptz,
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now()
);

create type match_status as enum ('notified', 'accepted', 'declined', 'no_response', 'completed');

create table request_matches (
    id              uuid primary key default gen_random_uuid(),
    request_id      uuid not null references blood_requests(id) on delete cascade,
    donor_user_id   uuid not null references users(id) on delete cascade,
    match_score     numeric(5,4),
    distance_km     numeric(6,2),
    status          match_status not null default 'notified',
    notified_at     timestamptz,
    responded_at    timestamptz,
    created_at      timestamptz not null default now(),
    unique (request_id, donor_user_id)
);
