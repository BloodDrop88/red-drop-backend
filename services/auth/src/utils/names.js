const MAX_NAME_LENGTH = 100;

// The first usable name among the candidates, with spaces tidied and cut to the length signup allows.
// Khmer, other scripts and emoji are kept as they are. Returns null when none of them has any text.
export function cleanName(...candidates) {
    for (const candidate of candidates) {
        const value = String(candidate ?? '').replace(/\s+/g, ' ').trim();
        if (!value) continue;
        // Cut by whole characters, so an emoji is never split in half.
        let name = '';
        for (const char of value) {
            if (name.length + char.length > MAX_NAME_LENGTH) break;
            name += char;
        }
        return name.trim();
    }
    return null;
}
