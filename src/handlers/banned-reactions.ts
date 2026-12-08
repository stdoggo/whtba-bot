import { DiscordAPIError, MessageReaction, PartialMessageReaction, PartialUser, User } from 'discord.js';
import { getServerSettings } from '../queries/get-server-settings';
import { isReactionBanned } from '../settings/banned-reactions';
import { describeError, isPermanentDiscordError, withRetry } from '../shared/discord';

const RETRY_DELAYS = [1000, 3000];

// Removes a reaction whose emoji is banned with /ban-reaction. Returns true when the
// emoji is banned, so the reaction is not counted as a vote. Never throws.
export const removeBannedReaction = async (reaction: MessageReaction | PartialMessageReaction,
	user: User | PartialUser, botUserId: string | undefined, prisma: any): Promise<boolean> => {
	const guildId = reaction.message.guildId;
	if (!guildId || user.id === botUserId) return false;
	const record = await getServerSettings(guildId, prisma);
	if (!isReactionBanned(record?.settings, reaction.emoji)) return false;
	try {
		await withRetry(() => reaction.users.remove(user.id), RETRY_DELAYS);
	}
	catch (error) {
		const hint = error instanceof DiscordAPIError && Number(error.code) === 50013
			? ' (the bot needs Manage Messages in this channel)' : '';
		if (!isPermanentDiscordError(error) || hint) {
			console.warn('Cannot remove banned reaction ' + (reaction.emoji.id ?? reaction.emoji.name) + hint + ': ' + describeError(error));
		}
	}
	return true;
};
