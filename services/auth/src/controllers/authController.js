import { z } from 'zod';
import { normalizeContact } from '../utils/contact.js';
import * as authService from '../services/authService.js';

const nameField = z.string().trim().min(1, 'Enter your name.').max(100);

const contactField = z
    .string()
    .refine((value) => normalizeContact(value) !== null, 'Enter a valid email or Cambodian phone number.')
    .transform(normalizeContact);

const passwordField = z.string().min(8, 'Use at least 8 characters.').max(72, 'Use at most 72 characters.');

const signupSchema = z.object({
    name: nameField,
    contact: contactField,
    password: passwordField,
});

const loginSchema = z.object({
    contact: contactField,
    password: z.string().min(1, 'Enter your password.'),
});

const adminUpdateSchema = z.object({
    name: nameField.optional(),
    contact: contactField.optional(),
    newPassword: passwordField.optional(),
});

const updateAccountSchema = adminUpdateSchema.extend({
    currentPassword: z.string().optional(),
});

const userParams = z.object({ id: z.uuid('This user does not exist.') });

export async function signup(req, res) {
    const input = signupSchema.parse(req.body);
    res.status(201).json(await authService.signup(input));
}

export async function login(req, res) {
    const input = loginSchema.parse(req.body);
    res.json(await authService.login(input));
}

export async function updateAccount(req, res) {
    const input = updateAccountSchema.parse(req.body);
    res.json(await authService.updateAccount(req.user.id, input));
}

export async function adminUpdateUser(req, res) {
    const { id } = userParams.parse(req.params);
    const input = adminUpdateSchema.parse(req.body);
    res.json(await authService.adminUpdateUser(req.user.id, id, input));
}
