import { Router } from 'express';
import { meRoutes } from './meRoutes.js';
import { requestsRoutes } from './requestsRoutes.js';
import { organizationsRoutes } from './organizationsRoutes.js';
import { adminRoutes } from './adminRoutes.js';
import { botRoutes } from './botRoutes.js';

export const apiRouter = Router();

apiRouter.use('/me', meRoutes);
apiRouter.use('/requests', requestsRoutes);
apiRouter.use('/organizations', organizationsRoutes);
apiRouter.use('/admin', adminRoutes);
apiRouter.use('/bot', botRoutes);
