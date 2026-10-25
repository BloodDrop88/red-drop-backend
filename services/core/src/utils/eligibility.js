// Days a donor waits after a confirmed donation (domain-rules.md, default).
export const COOLING_OFF_DAYS = 56;

// Today's calendar date in Cambodia as 'YYYY-MM-DD', so the day does not flip at 7 am.
export function todayInCambodia(now = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(now);
}

// First date the donor may give blood again, or null if they have never donated.
export function eligibleFrom(lastDonationDate) {
    if (!lastDonationDate) return null;
    const date = new Date(`${lastDonationDate}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + COOLING_OFF_DAYS);
    return date.toISOString().slice(0, 10);
}

// The latest last-donation date that is past cooling-off today, for matching queries.
export function lastEligibleDonationDate(today = todayInCambodia()) {
    const date = new Date(`${today}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - COOLING_OFF_DAYS);
    return date.toISOString().slice(0, 10);
}

export function isEligible(lastDonationDate, today = todayInCambodia()) {
    const from = eligibleFrom(lastDonationDate);
    return from === null || from <= today;
}