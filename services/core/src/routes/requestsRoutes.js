import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as requestsController from '../controllers/requestsController.js';

export const requestsRoutes = Router();

requestsRoutes.use(requireAuth);
requestsRoutes.get('/', requestsController.listFeed);
requestsRoutes.post('/', requestsController.create);
requestsRoutes.get('/:id', requestsController.getOne);
requestsRoutes.post('/:id/cancel', requestsController.cancel);
