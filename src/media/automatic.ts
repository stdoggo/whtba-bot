import { Message } from 'discord.js';
import { getServerSettings } from '../queries/get-server-settings';
import { getChannelSettings } from '../queries/get-channel-settings';
import { MediaHelperSettings, defaultMediaHelperSettings, mediaHelperSettings, mediaEnabledInChannel, messageLinksEnabled } from './settings';
import { MessageLink, MessagePreview, hasOtherLinks, resolveMessagePreviews } from './message-links';
import { suppressOriginalEmbeds } from './suppress';
import { findMediaLinks, MediaLink, proxyEmbedLine } from './sites';
import { isReactionChannelAllowed } from '../settings/reaction-channels';
import { ServerSettings } from '../settings/configure';

// Do not download or re-encode media. Discord unfurls the third-party URLs.
export type FixedMediaReplyHandler = (reply: Message, settings: ServerSettings) => Promise<void>;

export interface AutomaticMediaOptions {
	// Discord message links found in the message (see findMessageLinks).
	messageLinks?: MessageLink[];
	resolvePreviews?: (message: Message, links: MessageLink[]) => Promise<MessagePreview[]>;
	// Receives the reply when it holds message link previews, so the caller can remove
	// it if the original message is deleted afterwards.
	onPreviewReply?: (reply: Message) => void;
}

// Media-only channels delete messages without attachments or a qualifying link preview.
// When that is certain, no preview is sent; otherwise the caller removes the preview if
// the message is deleted after all.
const removedAsTextOnly = async (message: Message, prisma: any): Promise<boolean> => {
	if (message.attachments?.size || hasOtherLinks(message.content)) return false;
	try {
		const record = await getChannelSettings(message.channelId, prisma);
		return Boolean(record?.settings?.isTextForbidden);
	}
	catch {
		return false;
	}
};

export const handleAutomaticMedia = async (
	message: Message,
	prisma: any,
	links: MediaLink[] = findMediaLinks(message.content),
	onFixedReply?: FixedMediaReplyHandler,
	options: AutomaticMediaOptions = {},
): Promise<boolean> => {
	const messageLinks = options.messageLinks ?? [];
	if (!message.guildId || message.author?.bot || (!links.length && !messageLinks.length)) return false;
	let serverSettings: ServerSettings | undefined;
	let preferences: MediaHelperSettings = defaultMediaHelperSettings;
	try {
		const record = await getServerSettings(message.guildId, prisma);
		serverSettings = record?.settings as ServerSettings | undefined;
		preferences = mediaHelperSettings(serverSettings);
		if (!mediaEnabledInChannel(preferences, message.channelId)) return false;
	} catch (error) {
		// Existing servers with unavailable settings still use all-channel defaults.
		console.warn('Media settings unavailable, using defaults:', error);
	}
	const previews = messageLinks.length && messageLinksEnabled(preferences) && !await removedAsTextOnly(message, prisma)
		? await (options.resolvePreviews ?? resolveMessagePreviews)(message, messageLinks)
		: [];
	if (!links.length && !previews.length) return false;
	// The message link is shown first (Discord renders it as "#channel ›"), its preview below.
	const reply = await message.reply({
		content: [...links.map(proxyEmbedLine), ...previews.map(preview => preview.link.url)].join('\n\n'),
		embeds: previews.map(preview => preview.embed),
		allowedMentions: { parse: [], repliedUser: false },
	});
	if (previews.length) options.onPreviewReply?.(reply);
	// Message link previews have no original embed to replace and get no votes.
	if (!links.length) return true;
	// Hide the original preview right away; reactions below can take a few seconds.
	await suppressOriginalEmbeds(message);
	// Only converted replies receive WHTBA's own reactions, never ordinary bot messages.
	if (onFixedReply && serverSettings?.reactToBots === true &&
		isReactionChannelAllowed(serverSettings, message.channelId)) {
		try { await onFixedReply(reply, serverSettings); }
		catch (error) {
			console.error('Failed to add reactions to converted reply:', error);
		}
	}
	return true;
};
