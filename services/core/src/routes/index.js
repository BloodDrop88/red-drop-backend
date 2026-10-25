import { Router } from 'express';
import { meRoutes } from './meRoutes.js';
import { requestsRoutes } from './requestsRoutes.js';
import { organizationsRoutes } from './organizationsRoutes.js';
import { adminRoutes } from './adminRoutes.js';
import { botRoutes } from './botRoutes.js';
import { responsesRoutes } from './responsesRoutes.js';

export const apiRouter = Router();

apiRouter.use('/me', meRoutes);
apiRouter.use('/requests', requestsRoutes);
apiRouter.use('/responses', responsesRoutes);
apiRouter.use('/organizations', organizationsRoutes);
apiRouter.use('/admin', adminRoutes);
apiRouter.use('/bot', botRoutes);
