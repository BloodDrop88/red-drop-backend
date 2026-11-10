import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as authController from '../controllers/authController.js';

export const authRoutes = Router();

authRoutes.post('/signup', authController.signup);
authRoutes.post('/login', authController.login);
authRoutes.patch('/account', requireAuth, authController.updateAccount);
authRoutes.patch('/admin/users/:id', requireAuth, authController.adminUpdateUser);
