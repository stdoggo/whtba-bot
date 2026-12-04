import { DiscordAPIError, GuildMember, PermissionFlagsBits, PermissionsBitField } from 'discord.js';

// Small Discord helpers shared by the statistics scanner, link previews and moderation.

export const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

const EMBED_POLL_MS = 250;

// Discord adds link previews a moment after the message is created. discord.js updates
// the cached message when that MESSAGE_UPDATE arrives, so waiting on the object is
// enough; no extra API request is needed. Resolves false if none arrived in time.
export const waitForEmbeds = async (message: { embeds?: unknown[] | null }, timeoutMs = 3000): Promise<boolean> => {
	const until = Date.now() + timeoutMs;
	while (!message.embeds?.length && Date.now() < until) {
		await sleep(EMBED_POLL_MS);
	}
	return Boolean(message.embeds?.length);
};

// Errors that retrying will not fix: unknown channel or message, missing access or permissions.
const PERMANENT_ERROR_CODES = new Set([10003, 10008, 50001, 50013]);

export const isPermanentDiscordError = (error: unknown): boolean =>
	error instanceof DiscordAPIError && PERMANENT_ERROR_CODES.has(Number(error.code));

export const describeError = (error: unknown): string => error instanceof DiscordAPIError
	? error.code + ' ' + error.message : error instanceof Error ? error.message : String(error);

// Runs a Discord request; errors that may pass (network, 5xx) are retried after each
// delay in turn, permanent ones are thrown at once.
export const withRetry = async <T>(task: () => Promise<T>, delays: readonly number[]): Promise<T> => {
	for (let attempt = 0; ; attempt++) {
		try {
			return await task();
		}
		catch (error) {
			if (isPermanentDiscordError(error) || attempt >= delays.length) throw error;
			await sleep(delays[attempt]);
		}
	}
};

interface PermissionTarget {
	permissionsFor?(member: GuildMember): Readonly<PermissionsBitField> | null;
}

// Can the member open the channel and read its earlier messages?
export const canReadHistory = (channel: PermissionTarget | null | undefined, member: GuildMember | null | undefined): boolean =>
	Boolean(member && channel?.permissionsFor?.(member)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]));

// Server nickname, then global display name, then username.
export const displayNameOf = (
	author: { globalName?: string | null; username?: string | null } | null | undefined,
	member?: { displayName?: string | null } | null,
): string | null => member?.displayName ?? author?.globalName ?? author?.username ?? null;
