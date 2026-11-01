import { AppError } from '../utils/errors.js';
import * as telegramRepository from '../repositories/telegramRepository.js';
import * as responsesService from './responsesService.js';
import * as walkInsService from './walkInsService.js';

const WALK_IN_OUTCOMES = {
    walkin_donated: { outcome: 'donated', text: 'Recorded: donated. The donor has been thanked.' },
    walkin_ineligible: { outcome: 'ineligible', text: 'Recorded: not eligible today. Nothing was counted.' },
    walkin_noshow: { outcome: 'noshow', text: 'Recorded: did not come. Nothing was counted.' },
};

// A button tap in Telegram. The bot only forwards it: who tapped is worked out from the chat,
// and the same rules as the website apply (domain-rules.md permissions).
function plural(count, unit) {
    return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

export async function handleAction({ action, entityId, chatId }) {
    const link = await telegramRepository.findActiveLinkByChat(chatId);
    if (!link) throw new AppError(403, 'NOT_LINKED', 'This Telegram chat is not connected to a Red Drop account.');

    if (action === 'recv_yes') {
        await responsesService.confirm(link.user_id, entityId);
        return { result: 'confirmed', text: 'Thank you. The donation is confirmed.' };
    }
    if (action === 'recv_no') {
        const { askAgainInMinutes } = await responsesService.notYet(link.user_id, entityId);
        const when = plural(askAgainInMinutes >= 60 ? Math.round(askAgainInMinutes / 60) : askAgainInMinutes, askAgainInMinutes >= 60 ? 'hour' : 'minute');
        return { result: 'not_yet', text: `OK. We will ask again in ${when}.` };
    }
    if (WALK_IN_OUTCOMES[action]) {
        const { outcome, text } = WALK_IN_OUTCOMES[action];
        await walkInsService.resolve(link.user_id, entityId, outcome);
        return { result: outcome, text };
    }
    throw new AppError(400, 'UNKNOWN_ACTION', 'This button is not supported yet.');
}
