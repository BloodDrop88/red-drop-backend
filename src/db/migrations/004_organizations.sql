create type org_type as enum ('hospital', 'blood_bank', 'ngo');
create type org_member_role as enum ('org_admin', 'staff');

create table organizations (
    id            uuid primary key default gen_random_uuid(),
    name          text not null,
    type          org_type not null,
    address_text  text,
    latitude      numeric(9,6),
    longitude     numeric(9,6),
    phone         text,
    is_verified   boolean not null default false,
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now()
);

create table organization_memberships (
    id               uuid primary key default gen_random_uuid(),
    organization_id  uuid not null references organizations(id) on delete cascade,
    user_id          uuid not null references users(id) on delete cascade,
    role             org_member_role not null default 'staff',
    joined_at        timestamptz not null default now(),
    unique (organization_id, user_id)
);
