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
    let national = null;
    if (digits.startsWith('+855')) national = digits.slice(4);
    else if (digits.startsWith('855')) national = digits.slice(3);
    else if (digits.startsWith('0')) national = digits.slice(1);

    // People often keep the local leading 0 after the country code (+855 012 345 678), so drop it.
    if (national?.startsWith('0')) national = national.slice(1);

    const phone = national ? `+855${national}` : null;
    return phone && PHONE_RE.test(phone) ? phone : null;
}