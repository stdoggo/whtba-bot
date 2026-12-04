import { DiscordAPIError, Message } from 'discord.js';

// Hides the original link preview of a message whose link WHTBA converted.
// Discord keeps a suppressed message's preview hidden even when the preview is
// generated after the request (verified against the live API), so one successful
// request is enough. Transient API errors are retried.

const RETRY_DELAYS = [1000, 3000];
const NO_RETRY_CODES = new Set([10003, 10008, 50001, 50013]); // unknown channel/message, missing access/permissions

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const describe = (error: unknown) => error instanceof DiscordAPIError
	? error.code + ' ' + error.message : error instanceof Error ? error.message : String(error);

export const suppressOriginalEmbeds = async (message: Message): Promise<boolean> => {
	for (let attempt = 0; ; attempt++) {
		try {
			await message.suppressEmbeds(true);
			return true;
		}
		catch (error) {
			const fatal = error instanceof DiscordAPIError && NO_RETRY_CODES.has(Number(error.code));
			if (fatal || attempt >= RETRY_DELAYS.length) {
				const hint = error instanceof DiscordAPIError && Number(error.code) === 50013
					? ' (the bot needs Manage Messages in this channel)' : '';
				console.warn('Cannot suppress original embed of message ' + message.id + hint + ': ' + describe(error));
				return false;
			}
			await sleep(RETRY_DELAYS[attempt]);
		}
	}
};
