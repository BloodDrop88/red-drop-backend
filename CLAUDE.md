# CLAUDE.md — red-drop-backend

This file gives Claude Code (or any agent working in this repo) the context needed to build and extend the backend for **Red Drop** — a Blood Donation and Emergency Response Platform for Cambodia, built as a university final-year project.

This repo (`red-drop-backend`) is **one of three repos** in the `red-drop` org:
- `red-drop-backend` — this repo. Node.js/Express API + PostgreSQL + Socket.IO + Telegram notifications.
- `red-drop-frontend` — React/Vite/Zustand/Tailwind client. Not in scope here except as an API consumer.
- `red-drop-ml` — Python Flask/FastAPI microservice serving the two ML components. This repo calls it over HTTP; it does not implement ML logic itself.

Agents working in this repo should stay inside backend concerns: API, database, auth, real-time, notifications, and orchestration of calls to the ML service. Do not implement frontend components or ML model training here.

---

## 0. Current Milestone — Do Not Build Ahead of This

**Deadline right now: architecture & DB schema only, due Oct 4, 2026.** Core feature development doesn't start until Oct 5, per the project Gantt.

For this milestone, only produce:
- Repo scaffold (folder structure per Section 11, `package.json`, lint/format config)
- Database migrations implementing the schema in Section 5, plus a local seed script
- The schema/ER documentation itself (Section 5 already covers this — keep it in sync if it changes)
- API surface as a **route list only** — method, path, one-line description, no handler logic

**Do not yet implement:** the business logic in Section 7 (matching algorithm, notification flow, shortage-risk job), the ML client in Section 8, real auth/authorization logic, or working endpoint handlers. Those are next-phase work (Oct 5 – Nov 1).

If a prompt says "build the backend" or "implement X" without specifying phase, default to scaffold + schema + stub routes, and say explicitly what was deferred and why — don't silently build ahead of the milestone.

---

## 1. Problem & Scope

Cambodia currently coordinates urgent blood donation requests informally through Facebook posts. Red Drop replaces that with a structured platform covering 14 functional requirements across five areas:

1. **Donor management** — donor registration, profile, availability toggle
2. **Request & matching** — hospitals/blood banks raise requests, system matches eligible donors
3. **Notifications** — donors and staff are notified via Telegram and in-app
4. **Admin & analytics** — platform oversight, audit trail, reporting
5. **ML components** — (a) donor availability prediction, (b) shortage risk indicator

The project favors a **small, defensible, working system** over breadth. When in doubt, implement the simplest version that satisfies a requirement rather than the most sophisticated one — flag possible extensions as "future work" in code comments instead of building them now.

---

## 2. Tech Stack (locked in — do not substitute)

| Layer | Choice |
|---|---|
| Runtime / Framework | Node.js, Express |
| Database | PostgreSQL |
| Real-time | Socket.IO |
| Notifications | Telegram Bot API |
| ML integration | HTTP calls to `red-drop-ml` (Python Flask/FastAPI) |
| Auth | JWT (access + refresh tokens) |

Geolocation note: the project does **not** currently plan to use PostGIS. Proximity matching should be done with a haversine-distance calculation in application code (or the lightweight `cube`/`earthdistance` Postgres extensions if the DB layer needs to filter by radius efficiently). Flag to the team if this becomes a bottleneck — it's a deliberate scope simplification, not an oversight.

---

## 3. Architecture

```mermaid
flowchart LR
    FE[red-drop-frontend<br/>React/Vite] -->|REST + WebSocket| BE[red-drop-backend<br/>Express + Socket.IO]
    BE -->|SQL| DB[(PostgreSQL)]
    BE -->|HTTP: predict availability,<br/>compute shortage risk| ML[red-drop-ml<br/>Flask/FastAPI]
    BE -->|Bot API| TG[Telegram]
    TG -->|Webhook| BE
    Admin[Admin user via FE] --> BE
```

- The backend is the **single source of truth** and the only service that talks to PostgreSQL directly.
- The ML service is stateless from this repo's point of view: this backend sends it feature data and receives predictions/scores back, then persists the result. `red-drop-ml` never writes to the shared database.
- Telegram is the primary notification channel (not email/SMS) — donors link their account to a Telegram chat ID once, then receive match/request notifications as bot messages. The bot also needs an inbound webhook or long-polling handler in this repo to receive donor replies (accept/decline).
- Socket.IO is used for real-time updates to logged-in staff/admin dashboards (e.g. live match status on a request) — donors are notified primarily via Telegram, not sockets, since they may not have the app open.

---

## 4. Role & Access Model

Two site-level roles only:

- **`admin`** — platform-wide access: manage users, organizations, view all requests/analytics, verify organizations.
- **`user`** — default role for everyone else. A `user` may optionally have a **donor profile** (making them a donor) and may optionally hold **organization membership** (making them staff for a hospital/blood bank).

There is no separate "Donor" or "Requester" role at the `users` table level — those are capabilities layered on top of a `user`:

- Donor capability = presence of a row in `donor_profiles`.
- Requester/staff capability = presence of a row in `organization_memberships`, with sub-role `org_admin` or `staff`.

This means one person can be both a donor and a hospital staff member. Authorization middleware should check for these capabilities explicitly (e.g. `requireDonorProfile`, `requireOrgMembership(orgId, ['org_admin'])`), not assume role fields will represent them.

---

## 5. Database Schema (PostgreSQL)

Use UUIDs (`gen_random_uuid()`, via the `pgcrypto` extension) for all primary keys unless noted. All tables get `created_at timestamptz not null default now()`; tables that are mutated after creation also get `updated_at timestamptz not null default now()` (maintain via trigger or in application code).

```sql
create extension if not exists "pgcrypto";

-- ─────────────────────────────────────────────
-- Core identity
-- ─────────────────────────────────────────────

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

-- ─────────────────────────────────────────────
-- Donor management
-- ─────────────────────────────────────────────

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
    is_available        boolean not null default true,  -- donor's own on/off toggle
    availability_score  numeric(5,4),                    -- latest ML prediction, 0–1
    latitude            numeric(9,6),
    longitude           numeric(9,6),
    address_text        text,
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now()
);

-- ─────────────────────────────────────────────
-- Organizations (hospitals / blood banks)
-- ─────────────────────────────────────────────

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
    is_verified   boolean not null default false,   -- admin-gated, for analytics/trust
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

-- ─────────────────────────────────────────────
-- Requests & matching
-- ─────────────────────────────────────────────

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
    patient_info         text,        -- free text, keep minimal (no full medical record)
    latitude            numeric(9,6),  -- defaults to organization's location if not set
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
    match_score     numeric(5,4),   -- ML availability_score at time of match
    distance_km     numeric(6,2),   -- haversine distance donor <-> request, for transparency
    status          match_status not null default 'notified',
    notified_at     timestamptz,
    responded_at    timestamptz,
    created_at      timestamptz not null default now(),
    unique (request_id, donor_user_id)
);

create table donations (
    id                  uuid primary key default gen_random_uuid(),
    request_match_id    uuid references request_matches(id),  -- nullable: walk-in donations allowed
    donor_user_id        uuid not null references users(id),
    organization_id      uuid not null references organizations(id),
    donation_date        date not null default current_date,
    units_donated         integer not null default 1,
    notes                 text,
    created_at            timestamptz not null default now()
);
-- On insert: application logic should update donor_profiles.last_donation_date
-- and increment donor_profiles.num_donations (do this in a service function,
-- not a DB trigger, so it's easy to unit test).

-- ─────────────────────────────────────────────
-- Notifications
-- ─────────────────────────────────────────────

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

-- ─────────────────────────────────────────────
-- ML components
-- ─────────────────────────────────────────────

create table ml_predictions (
    id                     uuid primary key default gen_random_uuid(),
    donor_user_id          uuid not null references users(id) on delete cascade,
    predicted_availability boolean not null,
    probability_score      numeric(5,4) not null,
    model_version          text not null,
    predicted_at           timestamptz not null default now()
);
-- Written whenever the backend calls red-drop-ml's donor-availability endpoint
-- (e.g. on donor profile update, or periodically). donor_profiles.availability_score
-- should be kept in sync with the latest row here.

create type risk_level as enum ('low', 'medium', 'high', 'critical');

create table shortage_risk_indicators (
    id                     uuid primary key default gen_random_uuid(),
    organization_id        uuid references organizations(id),  -- null = national/regional level
    blood_group            blood_group_type not null,
    risk_level             risk_level not null,
    contributing_factors   jsonb not null default '{}',
    -- e.g. {"available_donors": 12, "open_requests_7d": 5, "days_since_last_fulfilled": 3}
    computed_at            timestamptz not null default now()
);
-- This is a RULE-BASED indicator (not a trained time-series model — deliberately
-- scoped down due to lack of historical Cambodian demand data). Compute it with a
-- scheduled job in this repo (see Section 8), not inside red-drop-ml.

-- ─────────────────────────────────────────────
-- Admin & analytics
-- ─────────────────────────────────────────────

create table audit_logs (
    id             uuid primary key default gen_random_uuid(),
    actor_user_id  uuid references users(id),
    action         text not null,       -- e.g. "request.created", "org.verified"
    target_table   text,
    target_id      uuid,
    metadata       jsonb not null default '{}',
    created_at     timestamptz not null default now()
);
```

### Indexing notes for Claude Code to apply in migrations
- `donor_profiles(blood_group, is_available)` — the hot path for matching queries.
- `blood_requests(status, urgency)` — for the open-requests dashboard.
- `request_matches(request_id)` and `request_matches(donor_user_id)`.
- `notifications(user_id, status)`.
- Consider a partial index on `donor_profiles` where `is_available = true` if the donor pool grows large.

---

## 6. API Design & Conventions

- Base path: `/api/v1`.
- Auth: JWT in `Authorization: Bearer <token>`. Short-lived access token + refresh token endpoint.
- Standard resources:
  - `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`
  - `GET/PATCH /users/me`
  - `POST/GET/PATCH /donor-profiles/me`
  - `GET/POST/PATCH /organizations`, `POST /organizations/:id/members`
  - `POST/GET/PATCH /requests`, `GET /requests/:id/matches`
  - `POST /requests/:id/matches/:matchId/respond` (donor accepts/declines)
  - `POST /donations`
  - `GET /notifications/me`
  - `GET /admin/analytics/*`, `POST /admin/organizations/:id/verify`
  - `POST /telegram/webhook` (bot inbound)
- Response shape: consistent JSON envelope, e.g. `{ data, error }`. Validation errors return `422` with field-level messages.
- Authorization middleware should compose: `requireAuth` → `requireRole('admin')` / `requireDonorProfile` / `requireOrgMembership(role?)` as needed per route — don't scatter ad-hoc role checks inside controllers.

---

## 7. Core Business Logic

**Matching flow** (triggered when a `blood_request` is created or re-opened):
1. Query `donor_profiles` where `blood_group` is compatible (start with exact match only — universal donor/recipient compatibility logic is a stretch goal, not required for the 14 FRs) and `is_available = true`.
2. Filter/sort by distance (haversine against the request's lat/long) within a configurable radius.
3. Call `red-drop-ml` for each candidate's current `availability_score` if it's stale (or use the cached `donor_profiles.availability_score`).
4. Rank candidates by a combination of `availability_score` and `distance_km`; create `request_matches` rows for the top N.
5. For each new match: send a Telegram notification, log a `notifications` row, emit a Socket.IO event to the requesting org's dashboard.
6. When a donor responds via the Telegram webhook, update `request_matches.status`, `responded_at`, and emit a socket update.
7. When enough donors accept to cover `units_needed`, set the request's `status` to `fulfilled` (or leave partial fulfillment logic to be confirmed with the team — flag as open question, see Section 10).

**Shortage risk indicator** (scheduled job, e.g. daily via `node-cron`):
1. For each `blood_group` (optionally per organization), compute simple rule-based factors: count of available donors, count of open/urgent requests in the last 7 days, days since last fulfilled request for that group.
2. Map to a `risk_level` via straightforward thresholds (document the thresholds in code comments — they're a design decision, not derived from data).
3. Insert a new `shortage_risk_indicators` row. Keep history rather than overwriting, so admins can see trend.

**Notification delivery:**
- All outbound Telegram sends go through one service module (`services/telegramService.js` or similar) so retry/failure handling lives in one place, not scattered across controllers.
- Every send attempt is logged as a `notifications` row before the Telegram API call, with `status` updated to `sent`/`failed` after.

---

## 8. ML Integration Contract

This backend expects `red-drop-ml` to expose (confirm exact paths with the ML repo, but design against this shape):

- `POST /predict/availability` — body: donor features (age, weight, hemoglobin, last_donation, num_donations, gender, blood_group) → returns `{ predicted_availability: bool, probability_score: number, model_version: string }`.

Shortage risk is **not** delegated to `red-drop-ml` — it's rule-based and computed in this repo (see Section 7), since it doesn't need a trained model.

Do not let a slow/unavailable ML service block request creation — if the ML call times out or fails, fall back to matching on `is_available` + distance alone, log the failure, and proceed. This is a defensibility point for the final report: the system should degrade gracefully, not hard-fail, when the ML service is down.

---

## 9. Environment Variables

```
DATABASE_URL=
JWT_ACCESS_SECRET=
JWT_REFRESH_SECRET=
TELEGRAM_BOT_TOKEN=
ML_SERVICE_BASE_URL=
PORT=
NODE_ENV=
```

---

## 10. Open Questions / Assumptions to Confirm With the Team

Flagging these honestly rather than silently deciding — they affect schema/logic above:

- **Partial fulfillment**: if `units_needed = 3` and 2 donors accept, does the request stay `matching` or move to a `partially_fulfilled` state? Schema above assumes binary fulfilled/not; add a status if the team wants finer granularity.
- **Blood type compatibility**: exact-match only vs. full ABO/Rh compatibility matrix — exact-match is assumed above for FYP scope.
- **Radius for matching**: no default radius is set in the schema; needs a config value once the team has a sense of realistic donor density in target areas.
- **Re-notification**: if a matched donor doesn't respond within some window, does the system re-match to the next candidate automatically? Not yet modeled — `request_matches.status = 'no_response'` exists but nothing currently acts on it.

---

## 11. Folder Structure (suggested)

```
src/
  config/           # db pool, env loading
  db/
    migrations/
    seeds/
  middleware/       # auth, role/capability checks, error handler
  modules/
    users/
    donors/
    organizations/
    requests/
    matching/
    notifications/
    ml/             # client for red-drop-ml
    admin/
  sockets/
  jobs/             # shortage-risk cron, notification retries
  utils/
tests/
```

Keep controllers thin — business logic (especially the matching algorithm and shortage risk calculation) belongs in service modules so it can be unit-tested without spinning up HTTP.
