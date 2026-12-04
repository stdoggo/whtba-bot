import { Attachment, Embed, Message, PartialMessage, TextChannel } from 'discord.js';
import { getChannelSettings } from '../queries/get-channel-settings';
import { getServerSettings } from '../queries/get-server-settings';
import { isReactionChannelAllowed } from '../settings/reaction-channels';
import { isReactionAuthorAllowed } from '../settings/bot-reactions';
import { isValidEnvironment, processInitialReactions } from '../utils';
import { RegisterMessageParams, registerMessage } from '../queries/register-message';
import { breaksMediaOnlyRule } from '../settings/media-only';
import { sleep } from '../shared/discord';

// No /g flag: a global regex keeps lastIndex between .test() calls.
const urlRegex = /(?:(?:https?|ftp|file):\/\/|www\.|ftp\.)(?:\([-A-Z0-9+&@#/%=~_|$?!:,.]*\)|[-A-Z0-9+&@#/%=~_|$?!:,.])*(?:\([-A-Z0-9+&@#/%=~_|$?!:,.]*\)|[A-Z0-9+&@#/%=~_|$])/im;
export const containsUrl = (text: string): boolean => urlRegex.test(text);
const WARNING_INTERVAL_MS = 3600000;
const lastWarning = new Map<string, number>();
export const shouldWarnChannel = (channelId: string, now = Date.now()): boolean => {
	const last = lastWarning.get(channelId);
	if (last !== undefined && now - last < WARNING_INTERVAL_MS) return false;
	lastWarning.set(channelId, now);
	return true;
};

const EMBED_WAIT_MS = 3000;
const EMBED_POLL_MS = 250;

// Discord adds link previews a moment after the message is created. discord.js updates
// the cached message when that MESSAGE_UPDATE arrives, so waiting on the object is
// enough; no extra API request is needed.
export const waitForEmbeds = async (message: Message | PartialMessage, timeoutMs = EMBED_WAIT_MS): Promise<void> => {
	const until = Date.now() + timeoutMs;
	while (!message.embeds?.length && Date.now() < until) {
		await sleep(EMBED_POLL_MS);
	}
};

// Returns 'deleted' when the message was removed under the channel's media-only rule.
export const processMessage = async (client: any, m: Message | PartialMessage, prisma: any): Promise<'deleted' | undefined> => {
	let message = m;
	if(!message?.guild?.id) message = await message.fetch();

	if (!message.guild || !message.author) return;
	// Never process our own messages. Other bots are allowed only when opted in.
	if (message.author.id === client.user?.id) return;
	if (message.author.bot) {
		const serverSettings = await getServerSettings(message.guild.id, prisma);
		if (!isReactionAuthorAllowed(message.author, client.user?.id, serverSettings?.settings)) return;
	}

	const v = await isValidEnvironment(message?.guild?.id);
	if (v?.pointOfFailure) {
		// Not set up yet: tell the channel once an hour instead of answering every message.
		if (shouldWarnChannel(message.channel.id)) {
			await message.channel.send(v.pointOfFailure + '\nYardım için sunucu yöneticisine başvur.')
				.catch((error: unknown) => console.warn('Setup warning could not be sent:', error));
		}
		return;
	}

	const channelId = message.channel.id;
	const serverId = message?.guild?.id;
	const userId = message?.author?.id;

	const [channelRecord, serverRecord] = await Promise.all([
		getChannelSettings(channelId, prisma),
		getServerSettings(serverId, prisma),
	]);
	const isTextForbidden = channelRecord?.settings?.isTextForbidden ?? 0;
	const allowEmbedReactionsChannel = Number(channelRecord?.settings?.allowEmbedReactions ?? 0);
	const allowEmbedReactionsServer = Number(serverRecord?.settings?.allowEmbedReactions ?? 0);

	let isReactableEmbed = false;

	// Link previews are not part of the create event; wait for Discord to add them.
	if(message.content && !message?.embeds?.length && (allowEmbedReactionsChannel || allowEmbedReactionsServer) && containsUrl(message.content)) {
		await waitForEmbeds(message);
	}
	if (message?.embeds?.length) {
		switch(allowEmbedReactionsChannel) {
			case 1:
				isReactableEmbed = false;
				break;
			case 2:
				isReactableEmbed = true;
				break;
			case 3:
				if(message?.embeds[0]?.data?.video) isReactableEmbed = true;
				break;
			case 4:
				if(message?.embeds[0]?.data?.thumbnail || message?.embeds[0]?.data?.video) isReactableEmbed = true;
				break;
			default:
				switch(allowEmbedReactionsServer) {
					case 1:
						isReactableEmbed = true;
						break;
					case 2:
						if(message?.embeds[0]?.data?.video) isReactableEmbed = true;
						break;
					case 3:
						if(message?.embeds[0]?.data?.thumbnail || message?.embeds[0]?.data?.video) isReactableEmbed = true;
						break;
					default:
						break;
				}
				break;
		}
	}

	if (breaksMediaOnlyRule({ textForbidden: Boolean(isTextForbidden), hasAttachment: Boolean(message.attachments.first()), hasMediaPreview: isReactableEmbed })) {
		await message.delete().catch((error: unknown) => console.warn('Could not delete text-only message ' + message.id + ':', error));
		return 'deleted';
	}

	if ((isReactableEmbed || message.attachments.first()) &&
		isReactionChannelAllowed(serverRecord?.settings, channelId)) {
		await processInitialReactions(message, serverRecord?.settings);
		try {
			await registerMessage(getMessageParams(channelId, serverId, userId, message), prisma);
		}
		catch (error) {
			console.error('Could not save media message ' + message.id + ':', error);
		}
	}
	return undefined;
};

export const getMessageParams = (channelId: string, serverId: string, userId: string, message: Message | PartialMessage) => {
	const content : Content = { data:[] };
	if (message?.embeds?.length) {
		message.embeds.forEach((embed: Embed) => {
			content.data.push({ url: String(embed?.url), title: String(embed?.title), contentType: String(embed?.video ? 'video' : '?') });
		});
	}
	if (message?.attachments?.first()) {
		message.attachments.forEach((attachment: Attachment) => {
			content.data.push({ url: String(attachment?.url), title: String(attachment?.name), contentType: String(attachment?.contentType) });
		});
	}
	const params : RegisterMessageParams = { channelId, content, dislikeCount: 1, likeCount: 1, interactions: 0, messageId: message.id, serverId, userId };
	const channelName = (message?.channel as TextChannel)?.name;
	const serverName = message?.guild?.name;
	const userName = message?.author?.username;
	if (channelName) params.channelName = channelName;
	if (serverName) params.serverName = serverName;
	if (userName) params.userName = userName;
	return params;
};

interface Content {
    data: ContentEntry[]
}

interface ContentEntry {
    url: string,
    title? : string,
    contentType? : string,
}
