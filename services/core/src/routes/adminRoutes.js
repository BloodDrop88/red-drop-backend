import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as requestsController from '../controllers/requestsController.js';

// Every admin action checks platformRole in its service function.
export const adminRoutes = Router();

adminRoutes.use(requireAuth);
adminRoutes.get('/requests', requestsController.adminList);
adminRoutes.post('/requests/:id/approve', requestsController.adminApprove);
adminRoutes.post('/requests/:id/reject', requestsController.adminReject);
adminRoutes.post('/requests/:id/confirm', requestsController.adminConfirmWaiting);
adminRoutes.post('/requests/:id/close', requestsController.adminClose);
