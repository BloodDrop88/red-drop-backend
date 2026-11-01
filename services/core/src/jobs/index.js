import cron from 'node-cron';
import { env } from '../config/env.js';
import * as requestsRepository from '../repositories/requestsRepository.js';
import * as responsesRepository from '../repositories/responsesRepository.js';
import { expireRequest, flagStale } from '../services/requestsService.js';
import { markNoShow } from '../services/responsesService.js';
import { expireWalkIn } from '../services/walkInsService.js';
import * as walkInsRepository from '../repositories/walkInsRepository.js';

// Runs `step` for every id, so one bad row is logged and skipped instead of stopping the rest. Returns how many changed.
async function each(ids, step, name) {
    let changed = 0;
    for (const id of ids) {
        try {
            if (await step(id)) changed += 1;
        } catch (err) {
            console.error(`Job ${name} failed for ${id}:`, err.message);
        }
    }
    return changed;
}

// One pass of every scheduled job (backend-guide.md, Scheduled jobs). Each change is a guarded update, so two
// copies of core running at once (for example a laptop and Render) never handle the same row twice.
export async function runJobs() {
    return {
        expired: await each(await requestsRepository.findDueToExpire(), expireRequest, 'expire'),
        noShows: await each(await responsesRepository.findNoShowCandidates(env.NOSHOW_MINUTES), markNoShow, 'noshow'),
        stale: await each(
            await requestsRepository.findStaleCandidates(env.STALE_MINUTES, env.CONFIRM_PROMPT_DELAY_MINUTES),
            flagStale,
            'stale',
        ),
        walkInsExpired: await each(await walkInsRepository.findDueToExpire(), expireWalkIn, 'walk-in expire'),
    };
}

export function startJobs() {
    if (!env.JOBS_ENABLED) {
        console.log('Scheduled jobs are off (JOBS_ENABLED=false)');
        return null;
    }
    const task = cron.schedule(
        '* * * * *',
        async () => {
            try {
                const result = await runJobs();
                if (Object.values(result).some(Boolean)) console.log(`Jobs: ${JSON.stringify(result)}`);
            } catch (err) {
                console.error('Scheduled jobs failed:', err.message);
            }
        },
        { noOverlap: true, name: 'red-drop-jobs' },
    );
    console.log('Scheduled jobs run every minute');
    return task;
}
