import { query } from '../config/db.js';

// Inside the transaction that creates the request.
export async function insert(client, { requestId, storageKey, format, mime, originalName, sizeBytes, uploadedBy }) {
    await client.query(
        `INSERT INTO core.request_documents (request_id, storage_key, format, mime, original_name, size_bytes, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [requestId, storageKey, format, mime, originalName, sizeBytes, uploadedBy],
    );
}

export async function findForRequest(requestId) {
    const { rows } = await query('SELECT * FROM core.request_documents WHERE request_id = $1', [requestId]);
    return rows[0] ?? null;
}

// Inside the transaction that registers the organization.
export async function insertForOrganization(client, { orgId, storageKey, format, mime, originalName, sizeBytes, uploadedBy }) {
    await client.query(
        `INSERT INTO core.organization_documents (org_id, storage_key, format, mime, original_name, size_bytes, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [orgId, storageKey, format, mime, originalName, sizeBytes, uploadedBy],
    );
}

export async function findForOrganization(orgId) {
    const { rows } = await query('SELECT * FROM core.organization_documents WHERE org_id = $1', [orgId]);
    return rows[0] ?? null;
}
