import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as walkInsController from '../controllers/walkInsController.js';

export const walkInsRoutes = Router();

walkInsRoutes.use(requireAuth);
walkInsRoutes.post('/:id/arrive', walkInsController.arrive);
walkInsRoutes.post('/:id/cancel', walkInsController.cancel);
walkInsRoutes.post('/:id/resolve', walkInsController.resolve);
