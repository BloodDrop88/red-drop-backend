// Allowed hospital documents (backend-guide.md: jpg, png or pdf, at most 5 MB).
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

// The file's real type from its first bytes, not from its name or the browser's claim, which anyone can fake.
const SIGNATURES = [
    { mime: 'image/jpeg', format: 'jpg', bytes: [0xff, 0xd8, 0xff] },
    { mime: 'image/png', format: 'png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
    { mime: 'application/pdf', format: 'pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] }, // "%PDF-"
];

// Returns { mime, format } for an allowed file, or null.
export function detectDocumentType(buffer) {
    const match = SIGNATURES.find(({ bytes }) => buffer.length >= bytes.length && bytes.every((b, i) => buffer[i] === b));
    return match ? { mime: match.mime, format: match.format } : null;
}
