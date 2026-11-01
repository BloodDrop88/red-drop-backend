const PHONE_RE = /^\+855\d{8,9}$/;

// A Cambodian phone number in one canonical form (+855...), or null. The same rules as the auth service's contact.
export function normalizePhone(raw) {
    const digits = raw.replace(/[\s\-().]/g, '');
    let national = null;
    if (digits.startsWith('+855')) national = digits.slice(4);
    else if (digits.startsWith('855')) national = digits.slice(3);
    else if (digits.startsWith('0')) national = digits.slice(1);

    // People often keep the local leading 0 after the country code (+855 012 345 678), so drop it.
    if (national?.startsWith('0')) national = national.slice(1);

    const phone = national ? `+855${national}` : null;
    return phone && PHONE_RE.test(phone) ? phone : null;
}
