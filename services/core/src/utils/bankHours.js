const TIME_ZONE = 'Asia/Phnom_Penh';
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function localNow(now) {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: TIME_ZONE,
        weekday: 'long',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    }).formatToParts(now);
    const part = (type) => parts.find((p) => p.type === type).value;
    return { day: DAYS.indexOf(part('weekday')), time: `${part('hour')}:${part('minute')}` };
}

// "07:00" and "17:30" become "7:00 AM" and "5:30 PM".
function twelveHour(time) {
    const [hour, minute] = time.split(':').map(Number);
    return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

// Whether a bank is open now and what to show about it. `hours` is the blood_banks column (migration 010).
export function bankOpening(hours, now = new Date()) {
    if (!hours || !hours.some(Boolean)) return { openNow: null, label: 'Hours not listed' };
    const { day, time } = localNow(now);
    const today = hours[day];
    if (today && today[0] <= time && time < today[1]) return { openNow: true, label: `Closes ${twelveHour(today[1])}` };
    if (today && time < today[0]) return { openNow: false, label: `Opens ${twelveHour(today[0])}` };
    for (let ahead = 1; ahead <= 7; ahead += 1) {
        const next = (day + ahead) % 7;
        if (hours[next]) return { openNow: false, label: `Opens ${twelveHour(hours[next][0])} ${DAYS[next]}` };
    }
    return { openNow: null, label: 'Hours not listed' };
}
