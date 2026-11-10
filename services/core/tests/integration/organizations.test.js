import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';

// Runs only with TEST_DATABASE_URL pointing at a throwaway, already migrated database, because it writes rows.
// It never falls back to DATABASE_URL, so a plain `npm test` cannot touch the shared database.
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'integration-test-secret-integration-test-secret';

describe('organizations and membership', { skip: TEST_DATABASE_URL ? false : 'set TEST_DATABASE_URL to run' }, () => {
    let pool;
    let server;
    let base;

    before(async () => {
        Object.assign(process.env, {
            DATABASE_URL: TEST_DATABASE_URL,
            JWT_SECRET,
            FRONTEND_URL: 'http://localhost:5173',
            BOT_SHARED_SECRET: 'test',
            CLOUDINARY_URL: '',
        });
        ({ pool } = await import('../../src/config/db.js'));
        const { app } = await import('../../src/app.js');
        await new Promise((resolve) => {
            server = app.listen(0, resolve);
        });
        base = `http://127.0.0.1:${server.address().port}/api/v1`;
    });

    after(async () => {
        await new Promise((resolve) => server.close(resolve));
        await pool.end();
    });

    async function createUser(name, role = 'user') {
        const id = randomUUID();
        await pool.query(
            `INSERT INTO identity.users (id, name, contact, password_hash, platform_role) VALUES ($1, $2, $3, 'x', $4)`,
            [id, name, `${id}@test.example`, role],
        );
        return { id, name, token: jwt.sign({ sub: id }, JWT_SECRET, { algorithm: 'HS256' }) };
    }

    async function linkTelegram(user) {
        const chatId = Math.floor(Math.random() * 1e12);
        await pool.query('INSERT INTO core.telegram_links (user_id, chat_id) VALUES ($1, $2)', [user.id, chatId]);
    }

    async function call(user, method, path, body) {
        const res = await fetch(`${base}${path}`, {
            method,
            headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        return { status: res.status, body: res.status === 204 ? null : await res.json() };
    }

    function orgBody(overrides = {}) {
        return {
            name: `Clinic ${randomUUID()}`,
            type: 'clinic',
            address: '1 Test Street, Phnom Penh',
            phone: '023 426 948',
            lat: 11.56,
            lng: 104.92,
            ...overrides,
        };
    }

    const joinBody = { phone: '012 345 678', title: 'Nurse', staffId: 'ST-1' };
    const me = async (user) => (await call(user, 'GET', '/me')).body;

    async function queuedTemplates(user) {
        const { rows } = await pool.query('SELECT template, params FROM core.notifications WHERE user_id = $1', [user.id]);
        return rows;
    }

    // A verified organization with one active org admin.
    async function verifiedOrg() {
        const owner = await createUser('Owner Person');
        const admin = await createUser('Platform Admin', 'admin');
        const { body: org } = await call(owner, 'POST', '/organizations', orgBody());
        assert.equal((await call(admin, 'POST', `/admin/organizations/${org.id}/verify`)).status, 200);
        return { org, owner, admin };
    }

    async function pendingJoin(org, name = 'New Staff') {
        const user = await createUser(name);
        assert.equal((await call(user, 'POST', `/organizations/${org.id}/join-requests`, joinBody)).status, 201);
        const { rows } = await pool.query('SELECT id FROM core.org_memberships WHERE org_id = $1 AND user_id = $2', [
            org.id,
            user.id,
        ]);
        return { user, requestId: rows[0].id };
    }

    test('registering creates a pending organization and a pending org admin', async () => {
        const user = await createUser('Applicant One');
        const { status, body: org } = await call(user, 'POST', '/organizations', orgBody());
        assert.equal(status, 201);
        assert.equal(org.status, 'pending');
        assert.equal(org.phone, '+85523426948');

        const { membership } = await me(user);
        assert.equal(membership.organizationId, org.id);
        assert.equal(membership.role, 'org_admin');
        assert.equal(membership.status, 'pending');
        assert.equal(membership.since, null);

        const { body: list } = await call(user, 'GET', `/organizations?search=${encodeURIComponent(org.name)}`);
        assert.deepEqual(list, [], 'an unverified organization is not in the picker');

        // Still a pending member: a request goes to review, not straight to donors.
        const stranger = await createUser('Stranger');
        assert.equal((await call(stranger, 'GET', `/organizations/${org.id}`)).status, 404);
        assert.equal((await call(user, 'GET', `/organizations/${org.id}`)).status, 200);
    });

    test('registering validates every field, and a blank location is not read as 0', async () => {
        const user = await createUser('Applicant Two');
        const { status, body } = await call(user, 'POST', '/organizations', {
            name: '',
            type: 'school',
            address: ' ',
            phone: 'hello',
            lat: '',
            lng: '',
        });
        assert.equal(status, 400);
        for (const field of ['name', 'type', 'address', 'phone', 'lat', 'lng']) {
            assert.ok(body.error.fields[field], `expected an error on ${field}`);
        }
    });

    test('one organization per name, whatever the capitalisation, and one membership per user', async () => {
        const first = await createUser('Applicant Three');
        const name = `Unique ${randomUUID()}`;
        assert.equal((await call(first, 'POST', '/organizations', orgBody({ name }))).status, 201);

        const second = await createUser('Applicant Four');
        const taken = await call(second, 'POST', '/organizations', orgBody({ name: name.toUpperCase() }));
        assert.equal(taken.status, 400);
        assert.ok(taken.body.error.fields.name);

        const again = await call(first, 'POST', '/organizations', orgBody());
        assert.equal(again.status, 409);
        assert.equal(again.body.error.code, 'ALREADY_IN_ORGANIZATION');
    });

    test('platform admins cannot register or join', async () => {
        const admin = await createUser('Admin Two', 'admin');
        assert.equal((await call(admin, 'POST', '/organizations', orgBody())).status, 403);
        const { org } = await verifiedOrg();
        assert.equal((await call(admin, 'POST', `/organizations/${org.id}/join-requests`, joinBody)).status, 403);
    });

    test('only platform admins see and decide registrations', async () => {
        const user = await createUser('Applicant Five');
        const { body: org } = await call(user, 'POST', '/organizations', orgBody());
        assert.equal((await call(user, 'GET', '/admin/organizations?status=pending')).status, 403);
        assert.equal((await call(user, 'POST', `/admin/organizations/${org.id}/verify`)).status, 403);
        assert.equal((await call(user, 'POST', `/admin/organizations/${org.id}/decline`, { reason: 'x' })).status, 403);
        assert.equal((await call(user, 'GET', `/admin/organizations/${org.id}/document`)).status, 403);

        const admin = await createUser('Admin Three', 'admin');
        const { body: pending } = await call(admin, 'GET', '/admin/organizations?status=pending');
        const row = pending.find((o) => o.id === org.id);
        assert.equal(row.applicant.name, 'Applicant Five');
        assert.equal(row.document, null);
        assert.equal((await call(admin, 'GET', `/admin/organizations/${org.id}/document`)).status, 404);
        assert.equal((await call(admin, 'GET', '/admin/organizations?status=nope')).status, 400);
    });

    test('verifying activates the applicant, who can then post verified requests', async () => {
        const owner = await createUser('Owner Two');
        const admin = await createUser('Admin Four', 'admin');
        await linkTelegram(owner);
        await linkTelegram(admin);
        const { body: org } = await call(owner, 'POST', '/organizations', orgBody());
        assert.ok((await queuedTemplates(admin)).some((n) => n.template === 'org_registered'));

        const verified = await call(admin, 'POST', `/admin/organizations/${org.id}/verify`);
        assert.equal(verified.body.status, 'verified');

        const { membership } = await me(owner);
        assert.equal(membership.status, 'active');
        assert.ok(membership.since);
        const told = (await queuedTemplates(owner)).find((n) => n.template === 'org_decided');
        assert.equal(told.params.approved, true);

        const { body: list } = await call(owner, 'GET', `/organizations?search=${encodeURIComponent(org.name)}`);
        assert.equal(list.length, 1);

        const { body: request } = await call(owner, 'POST', '/requests', { bloodType: 'O+', urgency: 'normal', unitsNeeded: 1 });
        assert.equal(request.status, 'verified');
        assert.equal(request.hospital.id, org.id);

        const twice = await call(admin, 'POST', `/admin/organizations/${org.id}/verify`);
        assert.equal(twice.status, 409);
        assert.equal(twice.body.error.code, 'INVALID_TRANSITION');
    });

    test('declining needs a reason, tells the applicant and frees the name', async () => {
        const owner = await createUser('Owner Three');
        const admin = await createUser('Admin Five', 'admin');
        await linkTelegram(owner);
        const { body: org } = await call(owner, 'POST', '/organizations', orgBody());

        assert.equal((await call(admin, 'POST', `/admin/organizations/${org.id}/decline`, { reason: ' ' })).status, 400);
        const declined = await call(admin, 'POST', `/admin/organizations/${org.id}/decline`, { reason: 'Unreadable.' });
        assert.equal(declined.body.status, 'declined');
        assert.equal((await me(owner)).membership, null);
        const told = (await queuedTemplates(owner)).find((n) => n.template === 'org_decided');
        assert.deepEqual([told.params.approved, told.params.reason], [false, 'Unreadable.']);

        assert.equal((await call(owner, 'POST', '/organizations', orgBody({ name: org.name }))).status, 201);
    });

    test('joining: only verified organizations, one at a time, with valid details', async () => {
        const { org } = await verifiedOrg();
        const user = await createUser('Joiner');

        const bad = await call(user, 'POST', `/organizations/${org.id}/join-requests`, { phone: 'nope', title: ' ' });
        assert.equal(bad.status, 400);
        assert.ok(bad.body.error.fields.phone);
        assert.ok(bad.body.error.fields.title);

        const applicant = await createUser('Pending Owner');
        const { body: unverified } = await call(applicant, 'POST', '/organizations', orgBody());
        assert.equal((await call(user, 'POST', `/organizations/${unverified.id}/join-requests`, joinBody)).status, 404);

        const joined = await call(user, 'POST', `/organizations/${org.id}/join-requests`, joinBody);
        assert.equal(joined.status, 201);
        assert.equal(joined.body.membership.role, 'staff');
        assert.equal(joined.body.membership.status, 'pending');
        assert.equal(joined.body.membership.title, 'Nurse');

        const twice = await call(user, 'POST', `/organizations/${org.id}/join-requests`, joinBody);
        assert.equal(twice.status, 409);

        // A pending member is not staff yet: their request still needs an admin.
        const { rows } = await pool.query('SELECT id FROM core.organizations WHERE status = $1 LIMIT 1', ['verified']);
        const notStaff = await call(user, 'POST', '/requests', {
            bloodType: 'O+',
            urgency: 'normal',
            unitsNeeded: 1,
            hospitalId: rows[0].id,
        });
        assert.equal(notStaff.body.status, 'pending');
    });

    test('the org admin reviews join requests, nobody else can', async () => {
        const { org, owner, admin } = await verifiedOrg();
        await linkTelegram(owner);
        const { user: applicant, requestId } = await pendingJoin(org, 'Sokha Applicant');
        await linkTelegram(applicant);

        const { body: requests } = await call(owner, 'GET', `/organizations/${org.id}/join-requests`);
        assert.equal(requests.length, 1);
        assert.deepEqual(
            [requests[0].name, requests[0].phone, requests[0].title, requests[0].staffId],
            ['Sokha Applicant', '+85512345678', 'Nurse', 'ST-1'],
        );

        const stranger = await createUser('Stranger Two');
        for (const user of [stranger, applicant, admin]) {
            assert.equal((await call(user, 'GET', `/organizations/${org.id}/join-requests`)).status, 403);
            assert.equal((await call(user, 'POST', `/join-requests/${requestId}/approve`)).status, 403);
            assert.equal((await call(user, 'POST', `/join-requests/${requestId}/decline`)).status, 403);
        }
        assert.equal((await call(stranger, 'POST', `/join-requests/${randomUUID()}/approve`)).status, 404);

        assert.equal((await call(owner, 'POST', `/join-requests/${requestId}/approve`)).status, 204);
        const { membership } = await me(applicant);
        assert.equal(membership.status, 'active');
        assert.ok(membership.since);
        const told = (await queuedTemplates(applicant)).find((n) => n.template === 'join_decided');
        assert.equal(told.params.approved, true);

        // Staff can see members, without phone numbers, but cannot review requests.
        const { body: members } = await call(applicant, 'GET', `/organizations/${org.id}/members`);
        assert.deepEqual(members.map((m) => m.name).sort(), ['Owner Person', 'Sokha Applicant']);
        assert.ok(members.every((m) => !('phone' in m) && !('contact' in m)));
        assert.equal((await call(stranger, 'GET', `/organizations/${org.id}/members`)).status, 403);
        const { user: another } = await pendingJoin(org, 'Another');
        assert.ok(another);
        assert.equal((await call(applicant, 'GET', `/organizations/${org.id}/join-requests`)).status, 403);

        const { body: request } = await call(applicant, 'POST', '/requests', { bloodType: 'A+', urgency: 'urgent', unitsNeeded: 1 });
        assert.equal(request.status, 'verified');
        assert.equal(request.owner.kind, 'organization');
    });

    test('the org admin of another organization cannot review', async () => {
        const { org } = await verifiedOrg();
        const { requestId } = await pendingJoin(org);
        const { owner: otherOwner } = await verifiedOrg();
        assert.equal((await call(otherOwner, 'POST', `/join-requests/${requestId}/approve`)).status, 403);
        assert.equal((await call(otherOwner, 'GET', `/organizations/${org.id}/join-requests`)).status, 403);
    });

    test('first tap wins when two admins approve together', async () => {
        const { org, owner, admin } = await verifiedOrg();
        const { user: second, requestId: secondRequest } = await pendingJoin(org, 'Second Admin');
        assert.equal((await call(owner, 'POST', `/join-requests/${secondRequest}/approve`)).status, 204);
        await pool.query("UPDATE core.org_memberships SET role = 'org_admin' WHERE user_id = $1", [second.id]);
        assert.ok(admin);

        const { requestId } = await pendingJoin(org);
        const results = await Promise.all([
            call(owner, 'POST', `/join-requests/${requestId}/approve`),
            call(second, 'POST', `/join-requests/${requestId}/decline`),
        ]);
        assert.deepEqual(results.map((r) => r.status).sort(), [204, 409]);
    });

    test('someone declined can ask again', async () => {
        const { org, owner } = await verifiedOrg();
        const { user, requestId } = await pendingJoin(org);
        await linkTelegram(user);
        assert.equal((await call(owner, 'POST', `/join-requests/${requestId}/decline`)).status, 204);
        assert.equal((await me(user)).membership, null);
        const told = (await queuedTemplates(user)).find((n) => n.template === 'join_decided');
        assert.equal(told.params.approved, false);

        const again = await call(user, 'POST', `/organizations/${org.id}/join-requests`, { ...joinBody, title: 'Doctor' });
        assert.equal(again.status, 201);
        assert.equal(again.body.membership.title, 'Doctor');
        assert.equal(again.body.membership.status, 'pending');
    });

    test('leaving: staff can, the last org admin cannot, and leaving ends staff rights', async () => {
        const { org, owner } = await verifiedOrg();
        const { user, requestId } = await pendingJoin(org);
        await call(owner, 'POST', `/join-requests/${requestId}/approve`);

        const left = await call(user, 'DELETE', '/me/membership');
        assert.equal(left.status, 200);
        assert.equal(left.body.membership, null);
        assert.equal((await call(user, 'GET', `/organizations/${org.id}/members`)).status, 403);
        assert.equal((await call(user, 'DELETE', '/me/membership')).status, 404);

        const last = await call(owner, 'DELETE', '/me/membership');
        assert.equal(last.status, 409);
        assert.equal(last.body.error.code, 'LAST_ORG_ADMIN');
        assert.equal((await me(owner)).membership.status, 'active');

        // Someone who left can ask to come back.
        assert.equal((await call(user, 'POST', `/organizations/${org.id}/join-requests`, joinBody)).status, 201);
    });

    test('a second org admin makes leaving possible', async () => {
        const { org, owner } = await verifiedOrg();
        const { user: second, requestId } = await pendingJoin(org);
        await call(owner, 'POST', `/join-requests/${requestId}/approve`);
        await pool.query("UPDATE core.org_memberships SET role = 'org_admin' WHERE user_id = $1", [second.id]);
        assert.equal((await call(owner, 'DELETE', '/me/membership')).status, 200);
        assert.equal((await call(second, 'DELETE', '/me/membership')).status, 409);
    });

    test('withdrawing a registration ends it and frees the name', async () => {
        const user = await createUser('Applicant Six');
        const { body: org } = await call(user, 'POST', '/organizations', orgBody());
        assert.equal((await call(user, 'DELETE', '/me/membership')).status, 200);
        const admin = await createUser('Admin Six', 'admin');
        const decided = await call(admin, 'POST', `/admin/organizations/${org.id}/verify`);
        assert.equal(decided.status, 409);
        assert.equal(decided.body.error.details.status, 'declined');
        assert.equal((await call(user, 'POST', '/organizations', orgBody({ name: org.name }))).status, 201);
    });

    test('withdrawing a join request', async () => {
        const { org, owner } = await verifiedOrg();
        const { user, requestId } = await pendingJoin(org);
        assert.equal((await call(user, 'DELETE', '/me/membership')).status, 200);
        assert.equal((await call(owner, 'POST', `/join-requests/${requestId}/approve`)).status, 409);
        const { body: requests } = await call(owner, 'GET', `/organizations/${org.id}/join-requests`);
        assert.deepEqual(requests, []);
    });
    async function activeMember(org, owner, name) {
        const { user, requestId } = await pendingJoin(org, name);
        assert.equal((await call(owner, 'POST', `/join-requests/${requestId}/approve`)).status, 204);
        const { body: members } = await call(owner, 'GET', `/organizations/${org.id}/members`);
        return { user, memberId: members.find((m) => m.name === name).id };
    }

    test('handing over: make another member admin, step down, then leave', async () => {
        const { org, owner } = await verifiedOrg();
        const { user: next, memberId } = await activeMember(org, owner, 'Next Admin');
        await linkTelegram(next);

        const promoted = await call(owner, 'POST', `/organizations/${org.id}/members/${memberId}/role`, { role: 'org_admin' });
        assert.equal(promoted.status, 200);
        assert.equal(promoted.body.find((m) => m.id === memberId).role, 'org_admin');
        assert.equal(promoted.body.find((m) => m.isMe).name, 'Owner Person');
        assert.equal((await me(next)).membership.role, 'org_admin');
        const told = (await queuedTemplates(next)).find((n) => n.template === 'role_changed');
        assert.deepEqual(told.params, { organization: org.name, role: 'org_admin' });

        // The new admin can now review join requests.
        assert.equal((await call(next, 'GET', `/organizations/${org.id}/join-requests`)).status, 200);

        // The old admin steps down to staff, then can leave.
        const ownerRow = promoted.body.find((m) => m.isMe);
        const steppedDown = await call(owner, 'POST', `/organizations/${org.id}/members/${ownerRow.id}/role`, { role: 'staff' });
        assert.equal(steppedDown.status, 200);
        assert.equal((await me(owner)).membership.role, 'staff');
        assert.equal((await call(owner, 'GET', `/organizations/${org.id}/join-requests`)).status, 403);
        assert.equal((await call(owner, 'DELETE', '/me/membership')).status, 200);
    });

    test('changing roles: only this organization\'s admins, never the last admin, only active members', async () => {
        const { org, owner } = await verifiedOrg();
        const { user: staff, memberId } = await activeMember(org, owner, 'Plain Staff');
        const path = `/organizations/${org.id}/members/${memberId}/role`;

        assert.equal((await call(staff, 'POST', path, { role: 'org_admin' })).status, 403, 'staff cannot promote');
        const { owner: otherOwner } = await verifiedOrg();
        assert.equal((await call(otherOwner, 'POST', path, { role: 'org_admin' })).status, 403);
        assert.equal((await call(owner, 'POST', path, { role: 'boss' })).status, 400);

        const { body: members } = await call(owner, 'GET', `/organizations/${org.id}/members`);
        const ownerRow = members.find((m) => m.isMe);
        const last = await call(owner, 'POST', `/organizations/${org.id}/members/${ownerRow.id}/role`, { role: 'staff' });
        assert.equal(last.status, 409);
        assert.equal(last.body.error.code, 'LAST_ORG_ADMIN');
        assert.equal((await me(owner)).membership.role, 'org_admin');

        // Asking for the role someone already has changes nothing.
        assert.equal((await call(owner, 'POST', path, { role: 'staff' })).status, 200);

        // A pending join request or someone who left is not a member.
        const { requestId } = await pendingJoin(org, 'Still Pending');
        assert.equal(
            (await call(owner, 'POST', `/organizations/${org.id}/members/${requestId}/role`, { role: 'org_admin' })).status,
            404,
        );
        assert.equal((await call(staff, 'DELETE', '/me/membership')).status, 200);
        assert.equal((await call(owner, 'POST', path, { role: 'org_admin' })).status, 404);
    });

    test('two admins stepping down at once leave one admin', async () => {
        const { org, owner } = await verifiedOrg();
        const { user: second, memberId } = await activeMember(org, owner, 'Second Admin');
        await call(owner, 'POST', `/organizations/${org.id}/members/${memberId}/role`, { role: 'org_admin' });
        const { body: members } = await call(owner, 'GET', `/organizations/${org.id}/members`);
        const ownerRow = members.find((m) => m.isMe);
        const results = await Promise.all([
            call(owner, 'POST', `/organizations/${org.id}/members/${ownerRow.id}/role`, { role: 'staff' }),
            call(second, 'POST', `/organizations/${org.id}/members/${memberId}/role`, { role: 'staff' }),
        ]);
        assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
        const { rows } = await pool.query(
            "SELECT count(*)::int AS count FROM core.org_memberships WHERE org_id = $1 AND role = 'org_admin' AND status = 'active'",
            [org.id],
        );
        assert.equal(rows[0].count, 1);
    });
});
