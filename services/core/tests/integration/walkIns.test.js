import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';

// Runs only with TEST_DATABASE_URL pointing at a throwaway, already migrated database, because it writes rows
// and runs the scheduled jobs. It never falls back to DATABASE_URL, so a plain `npm test` cannot touch the shared database.
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'integration-test-secret-integration-test-secret';
const BOT_SECRET = 'test';

describe('blood banks and walk-ins', { skip: TEST_DATABASE_URL ? false : 'set TEST_DATABASE_URL to run' }, () => {
    let pool;
    let server;
    let base;
    let runJobs;

    before(async () => {
        Object.assign(process.env, {
            DATABASE_URL: TEST_DATABASE_URL,
            JWT_SECRET,
            FRONTEND_URL: 'http://localhost:5173',
            BOT_SHARED_SECRET: BOT_SECRET,
            CLOUDINARY_URL: '',
        });
        ({ pool } = await import('../../src/config/db.js'));
        ({ runJobs } = await import('../../src/jobs/index.js'));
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

    async function call(user, method, path, body) {
        const res = await fetch(`${base}${path}`, {
            method,
            headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        return { status: res.status, body: res.status === 204 ? null : await res.json() };
    }

    async function createDonor(name = 'Dina Donor', bloodType = 'O+') {
        const user = await createUser(name);
        const saved = await call(user, 'PUT', '/me/donor-profile', { bloodType, lat: 11.57, lng: 104.92 });
        assert.equal(saved.status, 200);
        return user;
    }

    async function linkTelegram(user) {
        const chatId = Math.floor(Math.random() * 1e12);
        await pool.query('INSERT INTO core.telegram_links (user_id, chat_id) VALUES ($1, $2)', [user.id, chatId]);
        return chatId;
    }

    async function addStaff(orgId, name, role = 'staff') {
        const user = await createUser(name);
        await pool.query(
            `INSERT INTO core.org_memberships (org_id, user_id, role, title, status, decided_at) VALUES ($1, $2, $3, 'Nurse', 'active', now())`,
            [orgId, user.id, role],
        );
        return user;
    }

    // A verified organization with a bank, and two staff so first-tap-wins can be tested.
    async function partnerBank() {
        const { rows } = await pool.query(
            `INSERT INTO core.organizations (name, type, address, lat, lng, status)
             VALUES ($1, 'hospital', '1 Test Street', 11.58, 104.92, 'verified') RETURNING id`,
            [`Hospital ${randomUUID()}`],
        );
        const orgId = rows[0].id;
        const bank = await pool.query(
            `INSERT INTO core.blood_banks (org_id, name, address, lat, lng) VALUES ($1, $2, '1 Test Street', 11.58, 104.92) RETURNING id`,
            [orgId, `Bank ${randomUUID()}`],
        );
        const first = await addStaff(orgId, 'First Staff', 'org_admin');
        const second = await addStaff(orgId, 'Second Staff');
        return { orgId, bankId: bank.rows[0].id, first, second };
    }

    async function atTheDesk(setup, donor) {
        const { body: walkIn } = await call(donor, 'POST', `/blood-banks/${setup.bankId}/walk-ins`);
        assert.equal((await call(donor, 'POST', `/walk-ins/${walkIn.id}/arrive`)).status, 200);
        return walkIn;
    }

    const notifications = async (user, template) =>
        (await pool.query('SELECT * FROM core.notifications WHERE user_id = $1 AND template = $2', [user.id, template])).rows;

    test('the list shows partners, distance and opening hours, from the viewer', async () => {
        const donor = await createDonor();
        const setup = await partnerBank();
        const listed = `Listed Only ${randomUUID()}`;
        await pool.query(`INSERT INTO core.blood_banks (name, address, lat, lng) VALUES ($1, 'Somewhere', 11.6, 104.9)`, [listed]);

        const { body: found } = await call(donor, 'GET', `/blood-banks?search=${encodeURIComponent(listed)}`);
        assert.equal(found.length, 1);
        assert.equal(found[0].partner, false);
        assert.equal(found[0].openNow, null);
        assert.equal(found[0].hours, 'Hours not listed');
        assert.equal(typeof found[0].distanceKm, 'number');

        const { body: partner } = await call(donor, 'GET', `/blood-banks/${setup.bankId}`);
        assert.equal(partner.partner, true);
        assert.equal(partner.matchingRequest, null);
        assert.equal((await call(donor, 'GET', `/blood-banks/${randomUUID()}`)).status, 404);
    });

    test('a bank whose organization has no active staff is not a partner', async () => {
        const donor = await createDonor();
        const setup = await partnerBank();
        await pool.query("UPDATE core.org_memberships SET status = 'left' WHERE org_id = $1", [setup.orgId]);
        const { body } = await call(donor, 'GET', `/blood-banks/${setup.bankId}`);
        assert.equal(body.partner, false);
        const refused = await call(donor, 'POST', `/blood-banks/${setup.bankId}/walk-ins`);
        assert.equal(refused.status, 422);
        assert.equal(refused.body.error.code, 'NOT_PARTNER_BANK');
    });

    test('who may start: a donor who is eligible, one walk-in at a time', async () => {
        const setup = await partnerBank();
        const admin = await createUser('Admin', 'admin');
        assert.equal((await call(admin, 'POST', `/blood-banks/${setup.bankId}/walk-ins`)).status, 403);

        const notDonor = await createUser('Not A Donor');
        const missing = await call(notDonor, 'POST', `/blood-banks/${setup.bankId}/walk-ins`);
        assert.equal(missing.body.error.code, 'DONOR_PROFILE_MISSING');

        const resting = await createDonor('Resting Donor');
        await pool.query('UPDATE core.donor_profiles SET last_donation_date = CURRENT_DATE WHERE user_id = $1', [resting.id]);
        const cooling = await call(resting, 'POST', `/blood-banks/${setup.bankId}/walk-ins`);
        assert.equal(cooling.body.error.code, 'COOLING_OFF');
        assert.ok(cooling.body.error.details.eligibleFrom);

        const donor = await createDonor();
        const started = await call(donor, 'POST', `/blood-banks/${setup.bankId}/walk-ins`);
        assert.equal(started.status, 201);
        assert.equal(started.body.status, 'going');
        const again = await call(donor, 'POST', `/blood-banks/${setup.bankId}/walk-ins`);
        assert.equal(again.status, 409);
        assert.equal(again.body.error.code, 'ALREADY_WALKING_IN');
    });

    test('a donor can cancel before arriving, and start again', async () => {
        const setup = await partnerBank();
        const donor = await createDonor();
        const { body: walkIn } = await call(donor, 'POST', `/blood-banks/${setup.bankId}/walk-ins`);
        const stranger = await createDonor('Stranger');
        assert.equal((await call(stranger, 'POST', `/walk-ins/${walkIn.id}/cancel`)).status, 404);
        assert.equal((await call(donor, 'POST', `/walk-ins/${walkIn.id}/cancel`)).body.status, 'cancelled');
        assert.equal((await call(donor, 'POST', `/walk-ins/${walkIn.id}/arrive`)).status, 409);
        assert.equal((await call(donor, 'POST', `/blood-banks/${setup.bankId}/walk-ins`)).status, 201);
    });

    test('arriving messages every member but the donor, and shows at the desk', async () => {
        const setup = await partnerBank();
        await linkTelegram(setup.first);
        await linkTelegram(setup.second);
        const staffDonor = await addStaff(setup.orgId, 'Staff And Donor');
        await call(staffDonor, 'PUT', '/me/donor-profile', { bloodType: 'A+' });
        await linkTelegram(staffDonor);

        const walkIn = await atTheDesk(setup, staffDonor);
        assert.equal((await notifications(setup.first, 'walkin_staff')).length, 1);
        assert.equal((await notifications(setup.second, 'walkin_staff')).length, 1);
        assert.equal((await notifications(staffDonor, 'walkin_staff')).length, 0);
        const [message] = await notifications(setup.first, 'walkin_staff');
        assert.deepEqual([message.params.walkInId, message.params.bloodType], [walkIn.id, 'A+']);

        const { body: desk } = await call(setup.second, 'GET', `/organizations/${setup.orgId}/walk-ins`);
        assert.deepEqual(desk.map((w) => w.id), [walkIn.id]);
        const outsider = await createUser('Outsider');
        assert.equal((await call(outsider, 'GET', `/organizations/${setup.orgId}/walk-ins`)).status, 403);

        // A donor can never confirm their own donation, even when they are staff there.
        const own = await call(staffDonor, 'POST', `/walk-ins/${walkIn.id}/resolve`, { outcome: 'donated' });
        assert.equal(own.status, 403);
        assert.equal(own.body.error.code, 'DONOR_CANNOT_CONFIRM');
    });

    test('donated: credits the donor, thanks them and logs it', async () => {
        const setup = await partnerBank();
        const donor = await createDonor();
        await linkTelegram(donor);
        const walkIn = await atTheDesk(setup, donor);

        const other = await partnerBank();
        assert.equal((await call(other.first, 'POST', `/walk-ins/${walkIn.id}/resolve`, { outcome: 'donated' })).status, 403);
        const admin = await createUser('Admin Two', 'admin');
        assert.equal((await call(admin, 'POST', `/walk-ins/${walkIn.id}/resolve`, { outcome: 'donated' })).status, 403);
        assert.equal((await call(setup.first, 'POST', `/walk-ins/${walkIn.id}/resolve`, { outcome: 'nope' })).status, 400);

        const resolved = await call(setup.first, 'POST', `/walk-ins/${walkIn.id}/resolve`, { outcome: 'donated' });
        assert.equal(resolved.body.status, 'donated');
        assert.equal(resolved.body.resolvedBy, 'First Staff');

        const { body: me } = await call(donor, 'GET', '/me');
        assert.equal(me.donor.donations, 1);
        assert.equal(me.donor.available, false);
        assert.ok(me.donor.lastDonationDate);
        assert.equal((await notifications(donor, 'thank_you')).length, 1);
        const { rows } = await pool.query("SELECT outcome, handled_by FROM core.donation_log WHERE source_id = $1 AND kind = 'walkin'", [walkIn.id]);
        assert.deepEqual(rows, [{ outcome: 'donated', handled_by: setup.first.id }]);
        assert.deepEqual((await call(setup.second, 'GET', `/organizations/${setup.orgId}/walk-ins`)).body, []);

        // Cooling off now applies to the next walk-in.
        assert.equal((await call(donor, 'POST', `/blood-banks/${setup.bankId}/walk-ins`)).body.error.code, 'COOLING_OFF');
    });

    test('not eligible and did not come count nothing', async () => {
        for (const outcome of ['ineligible', 'noshow']) {
            const setup = await partnerBank();
            const donor = await createDonor();
            await linkTelegram(donor);
            const walkIn = await atTheDesk(setup, donor);
            assert.equal((await call(setup.second, 'POST', `/walk-ins/${walkIn.id}/resolve`, { outcome })).body.status, outcome);
            const { body: me } = await call(donor, 'GET', '/me');
            assert.equal(me.donor.donations, 0);
            assert.equal(me.donor.available, true);
            assert.equal((await notifications(donor, 'walkin_ineligible_donor')).length, outcome === 'ineligible' ? 1 : 0);
            assert.equal((await notifications(donor, 'thank_you')).length, 0);
        }
    });

    test('first tap wins, once: two staff together credit one donation', async () => {
        const setup = await partnerBank();
        const donor = await createDonor();
        const walkIn = await atTheDesk(setup, donor);
        const results = await Promise.all([
            call(setup.first, 'POST', `/walk-ins/${walkIn.id}/resolve`, { outcome: 'donated' }),
            call(setup.second, 'POST', `/walk-ins/${walkIn.id}/resolve`, { outcome: 'donated' }),
        ]);
        assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
        const loser = results.find((r) => r.status === 409);
        assert.ok(['First Staff', 'Second Staff'].includes(loser.body.error.details.handledBy));
        assert.equal((await call(donor, 'GET', '/me')).body.donor.donations, 1);
    });

    test("the bot's buttons: the tapper's message is left to the bot, everyone else's is edited", async () => {
        const setup = await partnerBank();
        const firstChat = await linkTelegram(setup.first);
        await linkTelegram(setup.second);
        const donor = await createDonor();
        const walkIn = await atTheDesk(setup, donor);
        await pool.query(
            "UPDATE core.notifications SET status = 'sent', message_id = 501 WHERE template = 'walkin_staff' AND params @> $1",
            [{ walkInId: walkIn.id }],
        );

        const tap = (action, chatId) =>
            fetch(`${base}/bot/actions`, {
                method: 'POST',
                headers: { 'X-Bot-Secret': BOT_SECRET, 'Content-Type': 'application/json' },
                body: JSON.stringify({ action, entityId: walkIn.id, chatId: String(chatId) }),
            });
        const first = await tap('walkin_donated', firstChat);
        assert.equal(first.status, 200);
        assert.equal((await first.json()).result, 'donated');

        assert.equal((await notifications(setup.first, 'walkin_staff_handled')).length, 0);
        const [edit] = await notifications(setup.second, 'walkin_staff_handled');
        assert.equal(edit.edit_message_id, '501');
        assert.deepEqual(edit.params, { donorName: 'Dina Donor', outcome: 'donated', staffName: 'First Staff' });

        const late = await tap('walkin_noshow', firstChat);
        assert.equal(late.status, 409);
        assert.equal((await late.json()).error.details.handledBy, 'First Staff');

        const stranger = await createUser('Stranger Three');
        const strangerChat = await linkTelegram(stranger);
        assert.equal((await tap('walkin_donated', strangerChat)).status, 403);
    });

    test('the outbox hands the edit to the bot', async () => {
        const setup = await partnerBank();
        const chatId = await linkTelegram(setup.first);
        await pool.query(
            `INSERT INTO core.notifications (user_id, chat_id, template, params, edit_message_id)
             VALUES ($1, $2, 'walkin_staff_handled', '{"marker":true}', 777)`,
            [setup.first.id, chatId],
        );
        // Older rows from other tests are queued too, so ask for enough.
        const res = await fetch(`${base}/bot/outbox/claim`, {
            method: 'POST',
            headers: { 'X-Bot-Secret': BOT_SECRET, 'Content-Type': 'application/json' },
            body: JSON.stringify({ limit: 50 }),
        });
        let claimed = await res.json();
        for (let i = 0; i < 10 && !claimed.some((n) => n.params.marker); i += 1) {
            const next = await fetch(`${base}/bot/outbox/claim`, {
                method: 'POST',
                headers: { 'X-Bot-Secret': BOT_SECRET, 'Content-Type': 'application/json' },
                body: JSON.stringify({ limit: 50 }),
            });
            claimed = await next.json();
        }
        assert.equal(claimed.find((n) => n.params.marker).editMessageId, 777);
    });

    test('the job expires both windows, and only past the deadline', async () => {
        const setup = await partnerBank();
        await linkTelegram(setup.second);

        const lateDonor = await createDonor('Late Donor');
        const { body: going } = await call(lateDonor, 'POST', `/blood-banks/${setup.bankId}/walk-ins`);
        const waitingDonor = await createDonor('Waiting Donor');
        const here = await atTheDesk(setup, waitingDonor);
        const onTimeDonor = await createDonor('On Time Donor');
        const { body: onTime } = await call(onTimeDonor, 'POST', `/blood-banks/${setup.bankId}/walk-ins`);
        await pool.query(
            "UPDATE core.notifications SET status = 'sent', message_id = 900 WHERE template = 'walkin_staff' AND params @> $1",
            [{ walkInId: here.id }],
        );
        await pool.query("UPDATE core.walk_ins SET expires_at = now() - interval '1 minute' WHERE id = ANY($1)", [[going.id, here.id]]);

        // Past the window, but before the job has run: refused anyway.
        assert.equal((await call(lateDonor, 'POST', `/walk-ins/${going.id}/arrive`)).status, 409);

        const { walkInsExpired } = await runJobs();
        assert.ok(walkInsExpired >= 2);

        const status = async (donor, id) => (await call(donor, 'GET', '/me/walk-ins')).body.find((w) => w.id === id).status;
        assert.equal(await status(lateDonor, going.id), 'expired');
        assert.equal(await status(waitingDonor, here.id), 'expired');
        assert.equal(await status(onTimeDonor, onTime.id), 'going');
        assert.equal((await call(waitingDonor, 'GET', '/me')).body.donor.donations, 0);

        // Staff can no longer decide it, and their message says so.
        assert.equal((await call(setup.first, 'POST', `/walk-ins/${here.id}/resolve`, { outcome: 'donated' })).status, 409);
        const [edit] = await notifications(setup.second, 'walkin_staff_handled');
        assert.equal(edit.params.outcome, 'expired');

        // An expired donor can start again.
        assert.equal((await call(lateDonor, 'POST', `/blood-banks/${setup.bankId}/walk-ins`)).status, 201);
    });

    test('an open request at the bank that the donor can give to is offered', async () => {
        const setup = await partnerBank();
        const donor = await createDonor('Offer Donor', 'A+');
        const noMatch = await call(setup.first, 'POST', '/requests', { bloodType: 'O+', urgency: 'normal', unitsNeeded: 1 });
        assert.equal(noMatch.body.status, 'verified');
        assert.equal((await call(donor, 'GET', `/blood-banks/${setup.bankId}`)).body.matchingRequest, null);

        const { body: match } = await call(setup.first, 'POST', '/requests', { bloodType: 'AB+', urgency: 'critical', unitsNeeded: 2 });
        const { body: bank } = await call(donor, 'GET', `/blood-banks/${setup.bankId}`);
        assert.deepEqual(bank.matchingRequest, { id: match.id, bloodType: 'AB+', urgency: 'critical', unitsNeeded: 2 });

        // Once they responded, it is not offered again.
        assert.equal((await call(donor, 'POST', `/requests/${match.id}/responses`)).status, 201);
        assert.equal((await call(donor, 'GET', `/blood-banks/${setup.bankId}`)).body.matchingRequest, null);
    });

    test('verifying a blood bank organization lists it as a partner', async () => {
        const owner = await createUser('Bank Owner');
        const admin = await createUser('Admin Three', 'admin');
        const name = `New Bank ${randomUUID()}`;
        const { body: org } = await call(owner, 'POST', '/organizations', {
            name, type: 'blood_bank', address: '2 Test Street', phone: '023 426 948', lat: 11.5, lng: 104.9,
        });
        const donor = await createDonor();
        assert.deepEqual((await call(donor, 'GET', `/blood-banks?search=${encodeURIComponent(name)}`)).body, []);
        assert.equal((await call(admin, 'POST', `/admin/organizations/${org.id}/verify`)).status, 200);
        const { body: banks } = await call(donor, 'GET', `/blood-banks?search=${encodeURIComponent(name)}`);
        assert.equal(banks.length, 1);
        assert.equal(banks[0].partner, true);
        assert.equal(banks[0].hours, 'Hours not listed');

        // A hospital is not listed just by being verified.
        const hospitalOwner = await createUser('Hospital Owner');
        const hospitalName = `New Hospital ${randomUUID()}`;
        const { body: hospital } = await call(hospitalOwner, 'POST', '/organizations', {
            name: hospitalName, type: 'hospital', address: '3 Test Street', phone: '023 426 948', lat: 11.5, lng: 104.9,
        });
        await call(admin, 'POST', `/admin/organizations/${hospital.id}/verify`);
        assert.deepEqual((await call(donor, 'GET', `/blood-banks?search=${encodeURIComponent(hospitalName)}`)).body, []);
    });
});
