import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as meController from '../controllers/meController.js';
import * as requestsController from '../controllers/requestsController.js';
import * as responsesController from '../controllers/responsesController.js';
import * as organizationsController from '../controllers/organizationsController.js';
import * as walkInsController from '../controllers/walkInsController.js';

export const meRoutes = Router();

meRoutes.use(requireAuth);
meRoutes.get('/', meController.getMe);
meRoutes.delete('/', meController.deleteAccount);
meRoutes.put('/donor-profile', meController.putDonorProfile);
meRoutes.patch('/availability', meController.patchAvailability);
meRoutes.get('/requests', requestsController.listMine);
meRoutes.get('/responses', responsesController.listMine);
meRoutes.post('/telegram/link-token', meController.createTelegramLinkToken);
meRoutes.post('/telegram/login', meController.linkTelegramFromLogin);
meRoutes.delete('/telegram', meController.deleteTelegram);
meRoutes.delete('/membership', organizationsController.leave);
meRoutes.get('/walk-ins', walkInsController.listMine);
meRoutes.get('/notifications', meController.listNotifications);
meRoutes.post('/notifications/read', meController.markNotificationsRead);
