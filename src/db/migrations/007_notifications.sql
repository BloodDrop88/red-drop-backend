create type notification_type as enum ('request_match', 'request_update', 'system', 'admin_broadcast');
create type notification_channel as enum ('telegram', 'in_app');
create type notification_status as enum ('pending', 'sent', 'failed', 'read');

create table telegram_links (
    id               uuid primary key default gen_random_uuid(),
    user_id          uuid not null unique references users(id) on delete cascade,
    telegram_chat_id text not null unique,
    linked_at        timestamptz not null default now()
);

create table notifications (
    id                  uuid primary key default gen_random_uuid(),
    user_id             uuid not null references users(id) on delete cascade,
    type                notification_type not null,
    channel             notification_channel not null,
    related_request_id  uuid references blood_requests(id),
    message_text        text not null,
    status              notification_status not null default 'pending',
    sent_at             timestamptz,
    created_at          timestamptz not null default now()
);
