import multer from 'multer';
import { MAX_DOCUMENT_BYTES } from '../utils/fileTypes.js';

// Reads one `document` file from a multipart form into memory (never to disk). JSON requests pass straight through.
// The file's real type is checked later from its bytes (utils/fileTypes.js).
export const documentUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1, fields: 10 },
}).single('document');
