import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireBotSecret } from '../middleware/botAuth.js';
import * as authController from '../controllers/authController.js';

export const authRoutes = Router();

authRoutes.post('/signup', authController.signup);
authRoutes.post('/login', authController.login);
authRoutes.post('/google', authController.google);
authRoutes.post('/facebook', authController.facebook);
authRoutes.post('/telegram', authController.telegram);
authRoutes.post('/social/complete', authController.completeProviderSignup);
// Continue with Telegram through the Telegram app (the bot asks "Log in to Red Drop?").
authRoutes.post('/telegram/app-login', authController.startTelegramAppLogin);
authRoutes.post('/telegram/app-login/poll', authController.pollTelegramAppLogin);
authRoutes.post('/bot/telegram-login', requireBotSecret, authController.botTelegramLogin);
authRoutes.post('/bot/telegram-login/answer', requireBotSecret, authController.botTelegramLoginAnswer);
authRoutes.get('/account', requireAuth, authController.getAccount);
authRoutes.patch('/account', requireAuth, authController.updateAccount);
authRoutes.post('/account/deletion-ticket', requireAuth, authController.createDeletionTicket);
authRoutes.patch('/admin/users/:id', requireAuth, authController.adminUpdateUser);
