import { DiscordAPIError, Message } from 'discord.js';
import { describeError, withRetry } from '../shared/discord';

// Hides the original link preview of a message whose link WHTBA converted.
// Discord keeps a suppressed message's preview hidden even when the preview is
// generated after the request (verified against the live API), so one successful
// request is enough. Transient API errors are retried.

const RETRY_DELAYS = [1000, 3000];

export const suppressOriginalEmbeds = async (message: Message): Promise<boolean> => {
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
