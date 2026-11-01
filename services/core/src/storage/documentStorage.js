import { v2 as cloudinary } from 'cloudinary';
import { env } from '../config/env.js';

// Documents live on Cloudinary as private files: there is no public URL, and the only way to open one
// is a signed link that expires (backend-guide.md, Security: uploads).
export const REQUEST_DOCUMENTS = 'red-drop/request-documents';
export const ORGANIZATION_DOCUMENTS = 'red-drop/organization-documents';
// Cloudinary stores jpg, png and pdf all as "image" resources.
const RESOURCE_TYPE = 'image';

if (env.CLOUDINARY_URL) {
    const { username: apiKey, password: apiSecret, hostname: cloudName } = new URL(env.CLOUDINARY_URL);
    cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: decodeURIComponent(apiSecret), secure: true });
}

export function isConfigured() {
    return Boolean(env.CLOUDINARY_URL);
}

// Uploads the file under a random name and returns its storage key.
export function uploadDocument(buffer, folder) {
    return new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
            { type: 'private', resource_type: RESOURCE_TYPE, folder, unique_filename: true, overwrite: false },
            (err, result) => (err ? reject(err) : resolve({ storageKey: result.public_id })),
        );
        stream.end(buffer);
    });
}

// A download link for one document that stops working after DOCUMENT_LINK_MINUTES.
export function signedLink({ storageKey, format }) {
    const expiresAt = new Date(Date.now() + env.DOCUMENT_LINK_MINUTES * 60_000);
    const url = cloudinary.utils.private_download_url(storageKey, format, {
        resource_type: RESOURCE_TYPE,
        type: 'private',
        expires_at: Math.floor(expiresAt.getTime() / 1000),
    });
    return { url, expiresAt: expiresAt.toISOString() };
}

// Best effort, for an upload whose request could not be saved.
export async function deleteDocument(storageKey) {
    try {
        await cloudinary.uploader.destroy(storageKey, { type: 'private', resource_type: RESOURCE_TYPE });
    } catch (err) {
        console.error(`Could not delete document ${storageKey}:`, err.message);
    }
}
