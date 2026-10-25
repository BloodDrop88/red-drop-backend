import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { documentUpload } from '../middleware/upload.js';
import * as requestsController from '../controllers/requestsController.js';
import * as responsesController from '../controllers/responsesController.js';

export const requestsRoutes = Router();

requestsRoutes.use(requireAuth);
requestsRoutes.get('/', requestsController.listFeed);
requestsRoutes.post('/', documentUpload, requestsController.create);
requestsRoutes.get('/:id', requestsController.getOne);
requestsRoutes.post('/:id/cancel', requestsController.cancel);
requestsRoutes.get('/:id/document', requestsController.documentLink);
requestsRoutes.get('/:id/responses', responsesController.listForRequest);
requestsRoutes.post('/:id/responses', responsesController.respond);
