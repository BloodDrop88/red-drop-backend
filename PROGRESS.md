# Red Drop Backend — Progress Recap

**Date:** 2026-09-23
**Repo:** `red-drop-backend` (one of three repos in the `red-drop` org — this one covers the API, database, auth, and real-time/notification wiring)

This document summarizes what has been built so far, why it was scoped the way it was, and gives step-by-step instructions to independently verify it — no need to trust the summary, every claim below is reproducible from a clean machine with Docker and Node installed.

---

## 1. Summary

Per the project plan, the milestone due **Oct 4, 2026** was scaffold + database schema + a route list only (no business logic). That milestone is complete. We then started on core feature development (originally scheduled Oct 5 – Nov 1) a bit early: **user authentication (JWT) is implemented and working end-to-end**, ahead of the Gantt schedule.

| Area | Status |
|---|---|
| Repo scaffold (folders, lint/format, package.json) | ✅ Done |
| Database schema (13 tables, all enums, indexes) | ✅ Done, migrated and verified |
| Local seed script | ✅ Done, idempotent |
| Full API route surface | ✅ Done (route list — method + path + description) |
| Auth (register / login / refresh, JWT) | ✅ Implemented and tested |
| Capability middleware (`requireAuth`, `requireRole`, `requireDonorProfile`, `requireOrgMembership`) | ✅ Implemented |
| `GET`/`PATCH /users/me` | ✅ Implemented (first protected route) |
| Donor profiles, organizations, requests/matching, donations, notifications, admin, Telegram webhook | ⏳ Still stubbed (`501 Not Implemented`) — next in queue |
| Matching algorithm, shortage-risk job, ML client | ⏳ Not started (deferred, per original plan) |

---

## 2. What's been built

### 2.1 Repo scaffold & tooling
- Node.js + Express, `pg` for Postgres, `socket.io` for real-time, `jsonwebtoken` + `bcryptjs` for auth, `dotenv` for config.
- ESLint (flat config) + Prettier configured and passing with zero warnings.
- Folder structure follows a modules-per-domain layout: `src/modules/{auth,users,donors,organizations,requests,donations,notifications,admin,matching,ml}`, plus `src/middleware`, `src/config`, `src/db`, `src/sockets`, `src/jobs`, `src/utils`.

### 2.2 Database schema & migrations
10 SQL migration files (`src/db/migrations/001`–`010`) create the full schema in dependency order: extensions → users → donor profiles → organizations → requests/matching → donations → notifications → ML tables → audit logs → indexes. A small custom runner (`src/db/migrate.js`) tracks applied migrations in a `schema_migrations` table, so re-running is a safe no-op.

**13 tables**, matching the design document exactly:
`users`, `donor_profiles`, `organizations`, `organization_memberships`, `blood_requests`, `request_matches`, `donations`, `telegram_links`, `notifications`, `ml_predictions`, `shortage_risk_indicators`, `audit_logs`, `schema_migrations` (migration bookkeeping).

Key design decisions baked into the schema:
- **Two site-level roles only** (`admin`, `user`). "Donor" and "hospital staff" are *capabilities*, not roles — a donor is a `user` with a row in `donor_profiles`; hospital staff is a `user` with a row in `organization_memberships`. One person can be both.
- **UUID primary keys**, haversine-ready lat/long columns (no PostGIS — deliberate scope simplification).
- Indexes on the documented hot paths: `donor_profiles(blood_group, is_available)`, `blood_requests(status, urgency)`, both foreign keys on `request_matches`, `notifications(user_id, status)`.

### 2.3 Seed data
`npm run seed` inserts a realistic local dataset: 1 admin, 1 hospital staff member (`org_admin` at Calmette Hospital), 2 donors (O+ and A-), and 1 open blood request. Safe to re-run — uses `ON CONFLICT` upserts, verified to produce identical rows on a second run.

### 2.4 API route surface
Every endpoint from the API design doc exists as a real Express route. Most are still stubs (return `501` with a clear JSON message) — auth and `/users/me` are the first to have real logic behind them:

| Method & Path | Status |
|---|---|
| `POST /api/v1/auth/register` | **Implemented** |
| `POST /api/v1/auth/login` | **Implemented** |
| `POST /api/v1/auth/refresh` | **Implemented** |
| `GET /api/v1/users/me` | **Implemented** (requires auth) |
| `PATCH /api/v1/users/me` | **Implemented** (requires auth) |
| `GET/POST/PATCH /api/v1/donor-profiles/me` | Stub |
| `GET/POST/PATCH /api/v1/organizations`, `POST /organizations/:id/members` | Stub |
| `POST/GET/PATCH /api/v1/requests`, `GET /requests/:id/matches`, `POST /requests/:id/matches/:matchId/respond` | Stub |
| `POST /api/v1/donations` | Stub |
| `GET /api/v1/notifications/me` | Stub |
| `POST /api/v1/telegram/webhook` | Stub |
| `GET /api/v1/admin/analytics/*`, `POST /api/v1/admin/organizations/:id/verify` | Stub |

### 2.5 Real business logic implemented: authentication
- **Register** — validates input (422 with field errors if invalid), rejects duplicate emails (422), hashes password with bcrypt, always creates the user with `role = 'user'` (an attacker cannot self-register as admin), returns access + refresh JWTs.
- **Login** — verifies password with bcrypt, rejects inactive/nonexistent users and wrong passwords with a generic 401 (doesn't leak which part was wrong), returns fresh tokens.
- **Refresh** — verifies the refresh token, re-checks the user is still active, issues a new short-lived access token. Refresh tokens are stateless (no revocation table in the schema) — a documented scope simplification, not an oversight.
- **Middleware** (`src/middleware/auth.js`, `src/middleware/capabilities.js`): `requireAuth` (verifies JWT, attaches `req.user`), `requireRole(role)`, `requireDonorProfile`, `requireOrgMembership(orgIdParam, roles)` — the composable capability checks the design calls for, checking actual DB rows rather than a role field.
- `GET`/`PATCH /users/me` now sit behind `requireAuth` and read/write the real `users` row.

---

## 3. Why some of this is "ahead of schedule"

The original plan scoped Oct 4 as scaffold + schema + route list only, with business logic starting Oct 5. We made a deliberate call to start auth early, since almost every other module (donor profiles, organizations, requests, matching) needs a logged-in user to authorize against — building it first unblocks everything else. Matching algorithm, notification delivery, the shortage-risk job, and the ML client integration are still untouched, exactly as originally scheduled.

---

## 4. How to test it yourself

Everything below is reproducible from scratch. Estimated time: ~5 minutes with Docker already installed.

### Prerequisites
- Node.js (tested on v24)
- Docker Desktop running

### Steps

```bash
# 1. Install dependencies
npm install

# 2. Start a local Postgres in Docker
docker run -d \
  --name red-drop-postgres \
  -e POSTGRES_USER=reddrop \
  -e POSTGRES_PASSWORD=reddrop \
  -e POSTGRES_DB=red_drop \
  -p 5432:5432 \
  postgres:16-alpine

# 3. Create your local .env (copy and edit, or use this directly for local testing)
cat > .env <<EOF
DATABASE_URL=postgres://reddrop:reddrop@localhost:5432/red_drop
JWT_ACCESS_SECRET=$(openssl rand -hex 32)
JWT_REFRESH_SECRET=$(openssl rand -hex 32)
TELEGRAM_BOT_TOKEN=
ML_SERVICE_BASE_URL=http://localhost:5000
PORT=4000
NODE_ENV=development
EOF

# 4. Run migrations (creates all 13 tables)
npm run migrate

# 5. Seed local dev data
npm run seed

# 6. Lint check (should be silent — zero warnings/errors)
npm run lint

# 7. Start the server
npm run dev
```

### Verifying the schema

```bash
docker exec red-drop-postgres psql -U reddrop -d red_drop -c "\dt"
```
Expect to see all 13 tables listed.

### Verifying the health check and stub routes

```bash
curl -s http://localhost:4000/health
# {"data":{"status":"ok"},"error":null}

curl -s -X POST http://localhost:4000/api/v1/requests
# {"data":null,"error":{"message":"Not implemented yet — deferred until core feature development begins."}}
```

### Verifying auth end-to-end

```bash
# Register a new user
curl -s -X POST http://localhost:4000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"prof@test.dev","password":"supersecret1","fullName":"Professor Test"}'
# -> 201, returns { user, accessToken, refreshToken }

# Try to access a protected route without a token
curl -s http://localhost:4000/api/v1/users/me
# -> 401 { "error": { "message": "Missing or malformed Authorization header" } }

# Access it with the token from registration
curl -s http://localhost:4000/api/v1/users/me \
  -H "Authorization: Bearer <accessToken from above>"
# -> 200, returns the user's own profile

# Login with wrong password
curl -s -X POST http://localhost:4000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"prof@test.dev","password":"wrongpassword"}'
# -> 401 Invalid email or password
```

---

## 5. Evidence — actual test run captured this session

The following is a real transcript from this session (JWTs truncated for readability), run against the exact steps above:

```
=== Register (missing fields) ===
422 {"error":{"message":"Validation failed","fields":{"password":"must be at least 8 characters","fullName":"required"}}}

=== Register (valid) ===
201 {"data":{"user":{"id":"16bacdc9-...","email":"newdonor@test.dev","full_name":"Test Donor","role":"user"},
     "accessToken":"eyJhbGci...","refreshToken":"eyJhbGci..."},"error":null}

=== Register duplicate email ===
422 {"error":{"message":"Email already registered","fields":{"email":"already registered"}}}

=== /users/me without token ===
401 {"error":{"message":"Missing or malformed Authorization header"}}

=== /users/me with token ===
200 {"data":{"id":"16bacdc9-...","email":"newdonor@test.dev","full_name":"Test Donor", ...},"error":null}

=== PATCH /users/me ===
200 {"data":{... ,"full_name":"Test Donor Updated","phone":"012345678", ...},"error":null}

=== Login (correct password) ===
200 {"data":{"user":{...},"accessToken":"...","refreshToken":"..."},"error":null}

=== Login (wrong password) ===
401 {"error":{"message":"Invalid email or password"}}

=== Refresh (valid token) ===
200 {"data":{"accessToken":"..."},"error":null}

=== Refresh (garbage token) ===
401 {"error":{"message":"Invalid or expired refresh token"}}
```

All 10 cases behaved as designed: validation, duplicate-email rejection, auth gating on protected routes, successful profile read/update, correct-password login, wrong-password rejection, and both refresh outcomes.

Migration idempotency and lint were also re-verified in this session: running `npm run migrate` and `npm run seed` a second time produced identical output with no duplicate rows, and `npm run lint` reports zero problems.

---

## 6. What's next

In dependency order, since each later module leans on the ones before it:
1. **Donor profiles** (`GET/POST/PATCH /donor-profiles/me`) — needed before matching can query candidates.
2. **Organizations** (`GET/POST/PATCH /organizations`, membership management) — needed before requests can be created by staff.
3. **Requests + matching** — the core matching algorithm (Section 7 of the design doc): blood-group filter, haversine distance, ML availability score, Telegram notification on match.
4. **Notifications + Telegram webhook** — donor accept/decline flow.
5. **Donations**, **admin analytics**, **shortage-risk cron job**, **ML client integration** — round out the remaining functional requirements.
