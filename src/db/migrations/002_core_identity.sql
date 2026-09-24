create type user_role as enum ('admin', 'user');
create type gender_type as enum ('male', 'female', 'other');

create table users (
    id              uuid primary key default gen_random_uuid(),
    email           text unique not null,
    phone           text unique,
    password_hash   text not null,
    full_name       text not null,
    gender          gender_type,
    date_of_birth   date,
    role            user_role not null default 'user',
    is_active       boolean not null default true,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now()
);
