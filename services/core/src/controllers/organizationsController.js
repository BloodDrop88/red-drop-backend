import { z } from 'zod';
import { normalizePhone } from '../utils/phone.js';
import { DONATION_FILTERS } from '../repositories/donationsRepository.js';
import * as organizationsService from '../services/organizationsService.js';

const ORGANIZATION_TYPES = ['hospital', 'blood_bank', 'clinic'];
const ADMIN_STATUSES = ['pending', 'verified', 'declined'];

const idParams = z.object({ id: z.uuid('This organization does not exist.') });
const joinRequestParams = z.object({ id: z.uuid('This join request does not exist.') });
const searchQuery = z.object({ search: z.string().trim().max(100).optional() });
const donationsQuery = z.object({ filter: z.enum(DONATION_FILTERS, { error: 'Unknown filter.' }).default('all') });
const adminListQuery = z.object({ status: z.enum(ADMIN_STATUSES, { error: 'Unknown status filter.' }).optional() });

function phoneField(message) {
    return z
        .string({ error: message })
        .transform(normalizePhone)
        .refine((phone) => phone !== null, { message });
}

// A form sends a missing number as empty text, which z.coerce would otherwise read as 0.
function coordinate(max) {
    return z.preprocess(
        (value) => (value === '' || value === null ? undefined : value),
        z.coerce
            .number({ error: "Share the organization's location, so donors can be matched to it." })
            .min(-max)
            .max(max),
    );
}

// Sent as JSON, or as multipart/form-data when a document is attached (then every field arrives as text).
const registerSchema = z.object({
    name: z.string({ error: 'Enter the organization name.' }).trim().min(1, 'Enter the organization name.').max(150),
    type: z.enum(ORGANIZATION_TYPES, { error: 'Choose the type of organization.' }),
    address: z.string({ error: 'Enter the address.' }).trim().min(1, 'Enter the address.').max(200),
    phone: phoneField('Enter a contact phone number, for example 023 426 948.'),
    lat: coordinate(90),
    lng: coordinate(180),
});

const joinSchema = z.object({
    phone: phoneField('Add a phone number so the admin can reach you.'),
    staffId: z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().max(50).optional()),
    title: z.string({ error: 'Enter your role or position.' }).trim().min(1, 'Enter your role or position.').max(100),
});

const declineSchema = z.object({
    reason: z.string({ error: 'Tell the applicant why.' }).trim().min(1, 'Tell the applicant why.').max(300),
});

export async function listVerified(req, res) {
    const { search } = searchQuery.parse(req.query);
    res.json(await organizationsService.listVerified(search));
}

export async function getOne(req, res) {
    const { id } = idParams.parse(req.params);
    res.json(await organizationsService.getOrganization(req.user.id, id));
}

export async function register(req, res) {
    const input = registerSchema.parse(req.body ?? {});
    // Set by the upload middleware when the form had a `document` file.
    const document = req.file ? { buffer: req.file.buffer, originalName: req.file.originalname } : null;
    res.status(201).json(await organizationsService.registerOrganization(req.user.id, input, document));
}

export async function requestToJoin(req, res) {
    const { id } = idParams.parse(req.params);
    const input = joinSchema.parse(req.body);
    res.status(201).json(await organizationsService.requestToJoin(req.user.id, id, input));
}

export async function listJoinRequests(req, res) {
    const { id } = idParams.parse(req.params);
    res.json(await organizationsService.listJoinRequests(req.user.id, id));
}

export async function listMembers(req, res) {
    const { id } = idParams.parse(req.params);
    res.json(await organizationsService.listMembers(req.user.id, id));
}

export async function listDonations(req, res) {
    const { id } = idParams.parse(req.params);
    const { filter } = donationsQuery.parse(req.query);
    res.json(await organizationsService.listDonations(req.user.id, id, filter));
}

// `role` is for platform admins approving someone into an organization with no admin; org admins approve as staff.
const approveBody = z.object({ role: z.enum(['staff', 'org_admin']).default('staff') });

export async function approveJoinRequest(req, res) {
    const { id } = joinRequestParams.parse(req.params);
    const { role } = approveBody.parse(req.body ?? {});
    await organizationsService.approveJoinRequest(req.user.id, id, role);
    res.status(204).end();
}

export async function adminJoinRequests(req, res) {
    res.json(await organizationsService.listJoinRequestsForAdmin(req.user.id));
}

export async function declineJoinRequest(req, res) {
    const { id } = joinRequestParams.parse(req.params);
    await organizationsService.declineJoinRequest(req.user.id, id);
    res.status(204).end();
}

export async function leave(req, res) {
    res.json(await organizationsService.leaveMembership(req.user.id));
}

export async function adminList(req, res) {
    const { status } = adminListQuery.parse(req.query);
    res.json(await organizationsService.listForAdmin(req.user.id, status));
}

export async function adminDocumentLink(req, res) {
    const { id } = idParams.parse(req.params);
    res.json(await organizationsService.getDocumentLink(req.user.id, id));
}

export async function adminVerify(req, res) {
    const { id } = idParams.parse(req.params);
    res.json(await organizationsService.verifyOrganization(req.user.id, id));
}

export async function adminDecline(req, res) {
    const { id } = idParams.parse(req.params);
    const { reason } = declineSchema.parse(req.body);
    res.json(await organizationsService.declineOrganization(req.user.id, id, reason));
}

const memberParams = z.object({
    id: z.uuid('This organization does not exist.'),
    memberId: z.uuid('This person is not a member of this organization.'),
});
const roleSchema = z.object({ role: z.enum(['org_admin', 'staff'], { error: 'Choose org_admin or staff.' }) });

export async function changeMemberRole(req, res) {
    const { id, memberId } = memberParams.parse(req.params);
    const { role } = roleSchema.parse(req.body);
    res.json(await organizationsService.changeMemberRole(req.user.id, id, memberId, role));
}
