const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+855\d{8,9}$/;

// Returns the contact in one canonical form, or null if it is neither a valid email nor a Cambodian phone number.
export function normalizeContact(raw) {
    const value = raw.trim();

    if (value.includes('@')) {
        const email = value.toLowerCase();
        return EMAIL_RE.test(email) ? email : null;
    }

    const digits = value.replace(/[\s\-().]/g, '');
    let phone = null;
    if (digits.startsWith('+855')) phone = digits;
    else if (digits.startsWith('855')) phone = `+${digits}`;
    else if (digits.startsWith('0')) phone = `+855${digits.slice(1)}`;

    return phone && PHONE_RE.test(phone) ? phone : null;
}