import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as organizationsController from '../controllers/organizationsController.js';

export const organizationsRoutes = Router();

organizationsRoutes.use(requireAuth);
organizationsRoutes.get('/', organizationsController.listVerified);
