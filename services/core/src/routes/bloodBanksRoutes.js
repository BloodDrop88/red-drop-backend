import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as walkInsController from '../controllers/walkInsController.js';

export const bloodBanksRoutes = Router();

bloodBanksRoutes.use(requireAuth);
bloodBanksRoutes.get('/', walkInsController.listBanks);
bloodBanksRoutes.get('/:id', walkInsController.getBank);
bloodBanksRoutes.post('/:id/walk-ins', walkInsController.start);
