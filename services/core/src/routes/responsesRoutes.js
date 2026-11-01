import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as responsesController from '../controllers/responsesController.js';

export const responsesRoutes = Router();

responsesRoutes.use(requireAuth);
responsesRoutes.post('/:id/withdraw', responsesController.withdraw);
responsesRoutes.post('/:id/confirm', responsesController.confirm);
responsesRoutes.post('/:id/not-yet', responsesController.notYet);
