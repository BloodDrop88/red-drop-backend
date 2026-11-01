import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as organizationsController from '../controllers/organizationsController.js';

export const joinRequestsRoutes = Router();

joinRequestsRoutes.use(requireAuth);
joinRequestsRoutes.post('/:id/approve', organizationsController.approveJoinRequest);
joinRequestsRoutes.post('/:id/decline', organizationsController.declineJoinRequest);
