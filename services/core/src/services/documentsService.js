import { AppError, fieldError } from '../utils/errors.js';
import { detectDocumentType } from '../utils/fileTypes.js';
import * as documentStorage from '../storage/documentStorage.js';

// Checks an uploaded file and stores it. Returns what the documents tables need, or throws a field error.
export async function storeDocument(document, folder) {
    const type = detectDocumentType(document.buffer);
    if (!type) throw fieldError('document', 'Attach a photo (JPG or PNG) or a PDF.');
    try {
        const { storageKey } = await documentStorage.uploadDocument(document.buffer, folder);
        return { storageKey, ...type, originalName: document.originalName.slice(0, 200), sizeBytes: document.buffer.length };
    } catch (err) {
        console.error('Document upload failed:', err.message);
        throw new AppError(502, 'DOCUMENT_UPLOAD_FAILED', 'The document could not be saved. Try again in a moment.');
    }
}
