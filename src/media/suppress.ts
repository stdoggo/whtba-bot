import { DiscordAPIError, Message, MessageFlags, PartialMessage } from 'discord.js';

// Hides the original link preview of a message whose link WHTBA converted.
//
// Discord adds link previews in a later MESSAGE_UPDATE, so a suppress request sent
// before that update can be followed by a preview that still shows. Converted
// messages are therefore watched for a short time: if a preview shows up without the
// suppress flag, it is suppressed again. Transient API errors are retried.

const WATCH_MS = 60000;
const VERIFY_AFTER_MS = 5000;
const MAX_RESUPPRESS = 3;
const RETRY_DELAYS = [1000, 3000];
const NO_RETRY_CODES = new Set([10003, 10008, 50001, 50013]); // unknown channel/message, missing access/permissions

interface Watch { expires: number; resuppressed: number; }
const watched = new Map<string, Watch>();

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const describe = (error: unknown) => error instanceof DiscordAPIError
	? error.code + ' ' + error.message : error instanceof Error ? error.message : String(error);

const isSuppressed = (message: Message | PartialMessage) =>
	Boolean(message.flags?.has(MessageFlags.SuppressEmbeds));

// One suppress request with retries for errors that may pass (network, 5xx).
const requestSuppress = async (message: Message | PartialMessage): Promise<boolean> => {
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

const prune = (now: number) => {
	for (const [id, watch] of watched) if (watch.expires <= now) watched.delete(id);
};

// Suppress again when the message shows a preview without the flag.
export const recheckSuppression = async (message: Message | PartialMessage, now = Date.now()): Promise<boolean> => {
	const watch = watched.get(message.id);
	if (!watch) return false;
	if (watch.expires <= now) {
		watched.delete(message.id);
		return false;
	}
	let current = message;
	if (current.partial) {
		try { current = await current.fetch(); }
		catch { return false; }
	}
	if (isSuppressed(current) || !current.embeds?.length) return false;
	if (watch.resuppressed >= MAX_RESUPPRESS) return false;
	watch.resuppressed++;
	console.warn('Link preview of message ' + current.id + ' appeared after it was suppressed; suppressing again.');
	return requestSuppress(current);
};

export const suppressOriginalEmbeds = async (message: Message, verifyAfterMs = VERIFY_AFTER_MS): Promise<boolean> => {
	const now = Date.now();
	prune(now);
	watched.set(message.id, { expires: now + WATCH_MS, resuppressed: 0 });
	const ok = await requestSuppress(message);
	if (!ok) {
		watched.delete(message.id);
		return false;
	}
	// A late preview normally arrives as a MESSAGE_UPDATE (see recheckSuppression);
	// fetching once more also covers an update the bot did not receive.
	if (verifyAfterMs > 0) {
		const timer = setTimeout(() => {
			Promise.resolve()
				.then(() => message.fetch())
				.then(fresh => recheckSuppression(fresh))
				.catch(() => undefined);
		}, verifyAfterMs);
		timer.unref?.();
	}
	return true;
};

export const isWatchedForSuppression = (messageId: string) => watched.has(messageId);
