create table audit_logs (
    id             uuid primary key default gen_random_uuid(),
    actor_user_id  uuid references users(id),
    action         text not null,
    target_table   text,
    target_id      uuid,
    metadata       jsonb not null default '{}',
    created_at     timestamptz not null default now()
);
