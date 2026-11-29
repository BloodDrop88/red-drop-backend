import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as requestsController from '../controllers/requestsController.js';
import * as organizationsController from '../controllers/organizationsController.js';
import * as statsController from '../controllers/statsController.js';
import * as usersController from '../controllers/usersController.js';

// Every admin action checks platformRole in its service function.
export const adminRoutes = Router();

adminRoutes.use(requireAuth);
adminRoutes.get('/stats', statsController.adminStats);
adminRoutes.get('/users', usersController.adminList);
adminRoutes.get('/requests', requestsController.adminList);
adminRoutes.post('/requests/:id/approve', requestsController.adminApprove);
adminRoutes.post('/requests/:id/reject', requestsController.adminReject);
adminRoutes.post('/requests/:id/confirm', requestsController.adminConfirmWaiting);
adminRoutes.post('/requests/:id/close', requestsController.adminClose);
adminRoutes.get('/organizations', organizationsController.adminList);
adminRoutes.get('/organizations/:id/document', organizationsController.adminDocumentLink);
adminRoutes.post('/organizations/:id/verify', organizationsController.adminVerify);
adminRoutes.post('/organizations/:id/decline', organizationsController.adminDecline);
adminRoutes.get('/join-requests', organizationsController.adminJoinRequests);
