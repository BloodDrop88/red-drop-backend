export const BLOOD_TYPES = ['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'];

// Red cell compatibility from domain-rules.md: which recipient types each donor type can give to.
const CAN_DONATE_TO = {
    'O-': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'],
    'O+': ['O+', 'A+', 'B+', 'AB+'],
    'A-': ['A-', 'A+', 'AB-', 'AB+'],
    'A+': ['A+', 'AB+'],
    'B-': ['B-', 'B+', 'AB-', 'AB+'],
    'B+': ['B+', 'AB+'],
    'AB-': ['AB-', 'AB+'],
    'AB+': ['AB+'],
};

export function canDonate(donorType, recipientType) {
    return CAN_DONATE_TO[donorType]?.includes(recipientType) ?? false;
}

// Recipient types a donor of `donorType` can give to (used to catch a donor up on open requests).
export function compatibleRecipientTypes(donorType) {
    return CAN_DONATE_TO[donorType] ?? [];
}

// Donor types that can give to someone who needs `recipientType` (used by matching).
export function compatibleDonorTypes(recipientType) {
    return BLOOD_TYPES.filter((donorType) => canDonate(donorType, recipientType));
}
