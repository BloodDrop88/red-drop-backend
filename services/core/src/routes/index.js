import { Router } from 'express';
import { meRoutes } from './meRoutes.js';

export const apiRouter = Router();

apiRouter.use('/me', meRoutes);
