import { z } from 'zod';
import { normalizeContact } from '../utils/contact.js';
import * as authService from '../services/authService.js';

const contactField = z
    .string()
    .refine((value) => normalizeContact(value) !== null, 'Enter a valid email or Cambodian phone number.')
    .transform(normalizeContact);

const signupSchema = z.object({
    name: z.string().trim().min(1, 'Enter your name.').max(100),
    contact: contactField,
    password: z.string().min(8, 'Use at least 8 characters.').max(72, 'Use at most 72 characters.'),
});

const loginSchema = z.object({
    contact: contactField,
    password: z.string().min(1, 'Enter your password.'),
});

export async function signup(req, res) {
    const input = signupSchema.parse(req.body);
    res.status(201).json(await authService.signup(input));
}

export async function login(req, res) {
    const input = loginSchema.parse(req.body);
    res.json(await authService.login(input));
}