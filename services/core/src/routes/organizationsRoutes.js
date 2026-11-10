import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { documentUpload } from '../middleware/upload.js';
import * as organizationsController from '../controllers/organizationsController.js';
import * as walkInsController from '../controllers/walkInsController.js';

export const organizationsRoutes = Router();

organizationsRoutes.use(requireAuth);
organizationsRoutes.get('/', organizationsController.listVerified);
organizationsRoutes.post('/', documentUpload, organizationsController.register);
organizationsRoutes.get('/:id', organizationsController.getOne);
organizationsRoutes.post('/:id/join-requests', organizationsController.requestToJoin);
organizationsRoutes.get('/:id/join-requests', organizationsController.listJoinRequests);
organizationsRoutes.get('/:id/members', organizationsController.listMembers);
organizationsRoutes.post('/:id/members/:memberId/role', organizationsController.changeMemberRole);
organizationsRoutes.get('/:id/donations', organizationsController.listDonations);
organizationsRoutes.get('/:id/walk-ins', walkInsController.listAtDesk);
