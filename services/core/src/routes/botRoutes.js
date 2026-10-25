import { Router } from 'express';
import { requireBotSecret } from '../middleware/botAuth.js';
import * as botController from '../controllers/botController.js';

// Called only by the red-drop-bot service, never by browsers.
export const botRoutes = Router();

botRoutes.use(requireBotSecret);
botRoutes.post('/link', botController.link);
botRoutes.post('/unlink', botController.unlink);
botRoutes.post('/status', botController.status);
botRoutes.post('/outbox/claim', botController.claimOutbox);
botRoutes.post('/outbox/:id/result', botController.reportResult);
botRoutes.post('/actions', botController.action);
