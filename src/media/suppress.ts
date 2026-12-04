import { DiscordAPIError, Message } from 'discord.js';
import { describeError, waitForEmbeds, withRetry } from '../shared/discord';

// Hides the original link preview of a message whose link WHTBA converted.
//
// Discord builds a link preview 1-4 s after the message is sent (measured with an
// uncached X link). A suppression sent before that is stored, but the late preview
// still reaches the Discord app and stays on screen until it is reloaded. So the
// suppression waits until the preview has arrived; Discord then sends the app the
// suppressed message last. Transient API errors are retried.

const PREVIEW_WAIT_MS = 10000;
const RETRY_DELAYS = [1000, 3000];

export const suppressOriginalEmbeds = async (message: Message, previewWaitMs = PREVIEW_WAIT_MS): Promise<boolean> => {
	await waitForEmbeds(message, previewWaitMs);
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
