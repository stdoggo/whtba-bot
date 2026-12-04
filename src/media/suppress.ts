import { DiscordAPIError, Message, PartialMessage } from 'discord.js';
import { describeError, withRetry } from '../shared/discord';

// Hides the original link preview of a message whose link WHTBA converted.
//
// Discord stores the suppression even when the preview is generated after the
// request, but that late preview still reaches clients in a separate update and stays
// on screen until the app is reloaded (verified: the API reported the message as
// suppressed with no embeds while the app showed the preview). The bot receives the
// same update, so it suppresses once more; clients then get an update without the
// preview as the last word.

const RETRY_DELAYS = [1000, 3000];
const LATE_PREVIEW_WINDOW_MS = 60000;
const MAX_RESUPPRESS = 2;

interface Watch { expires: number; left: number; }
const watched = new Map<string, Watch>();

const requestSuppress = async (message: Message | PartialMessage): Promise<boolean> => {
	try {
		await withRetry(() => message.suppressEmbeds(true), RETRY_DELAYS);
		return true;
	}
	catch (error) {
		const hint = error instanceof DiscordAPIError && Number(error.code) === 50013
			? ' (the bot needs Manage Messages in this channel)' : '';
		console.warn('Cannot suppress original embed of message ' + message.id + hint + ': ' + describeError(error));
		return false;
	}
};

export const suppressOriginalEmbeds = async (message: Message): Promise<boolean> => {
	const now = Date.now();
	for (const [id, watch] of watched) if (watch.expires <= now) watched.delete(id);
	const ok = await requestSuppress(message);
	if (ok) watched.set(message.id, { expires: now + LATE_PREVIEW_WINDOW_MS, left: MAX_RESUPPRESS });
	return ok;
};

// Called for every message update. A converted message that gets previews again
// (whatever its flags say) is suppressed once more.
export const resuppressLatePreview = async (message: Message | PartialMessage, now = Date.now()): Promise<boolean> => {
	const watch = watched.get(message.id);
	if (!watch || !message.embeds?.length) return false;
	if (watch.expires <= now || watch.left <= 0) {
		watched.delete(message.id);
		return false;
	}
	watch.left--;
	console.log('Late link preview on message ' + message.id + '; suppressing again so it disappears for everyone.');
	return requestSuppress(message);
};
