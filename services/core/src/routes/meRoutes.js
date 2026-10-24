import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as meController from '../controllers/meController.js';

export const meRoutes = Router();

meRoutes.use(requireAuth);
meRoutes.get('/', meController.getMe);
meRoutes.put('/donor-profile', meController.putDonorProfile);
meRoutes.patch('/availability', meController.patchAvailability);