create type blood_group_type as enum (
    'A+','A-','B+','B-','AB+','AB-','O+','O-'
);

create table donor_profiles (
    id                  uuid primary key default gen_random_uuid(),
    user_id             uuid not null unique references users(id) on delete cascade,
    blood_group         blood_group_type not null,
    weight_kg           numeric(5,2),
    hemoglobin_level    numeric(4,2),
    last_donation_date  date,
    num_donations       integer not null default 0,
    is_available        boolean not null default true,
    availability_score  numeric(5,4),
    latitude            numeric(9,6),
    longitude           numeric(9,6),
    address_text        text,
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now()
);
