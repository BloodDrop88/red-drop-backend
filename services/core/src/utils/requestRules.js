// Request statuses and transitions from domain-rules.md. Anything not listed here is rejected with 409.
const TRANSITIONS = {
    pending: ['verified', 'rejected', 'cancelled'],
    verified: ['responding', 'fulfilled', 'cancelled', 'expired'],
    responding: ['verified', 'fulfilled', 'cancelled', 'expired'],
    fulfilled: [],
    rejected: [],
    cancelled: [],
    expired: [],
};

export const REQUEST_STATUSES = Object.keys(TRANSITIONS);

// Shown in the public feed and alertable to donors.
export const OPEN_STATUSES = ['verified', 'responding'];
export const CLOSED_STATUSES = ['fulfilled', 'rejected', 'cancelled', 'expired'];

export const URGENCIES = ['normal', 'urgent', 'critical'];

// How long a request stays open once verified (domain-rules.md, default).
export const DEADLINE_HOURS = { critical: 12, urgent: 24, normal: 72 };

export function canTransition(from, to) {
    return TRANSITIONS[from]?.includes(to) ?? false;
}

// Every status that may move to `to`, for guarded updates (`WHERE status = ANY(...)`).
export function fromStatesFor(to) {
    return REQUEST_STATUSES.filter((from) => canTransition(from, to));
}
