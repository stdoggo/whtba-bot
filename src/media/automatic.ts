import { Message, MessageReplyOptions } from 'discord.js';
import { getServerSettings } from '../queries/get-server-settings';
import { getChannelSettings } from '../queries/get-channel-settings';
import { MediaHelperSettings, defaultMediaHelperSettings, mediaHelperSettings, mediaEnabledInChannel, messageLinksEnabled } from './settings';
import { MessageLink, MessagePreview, hasOtherLinks, resolveMessagePreviews } from './message-links';
import { suppressOriginalEmbeds } from './suppress';
import { findMediaLinks, MediaLink, proxyEmbedLine } from './sites';
import { fetchPost, Post } from './posts';
import { cardMessage } from './cards';
import { keepMedia } from './lasting';
import { isReactionChannelAllowed } from '../settings/reaction-channels';
import { breaksMediaOnlyRule } from '../settings/media-only';
import { ServerSettings } from '../settings/configure';
import { describeError } from '../shared/discord';

// Answers social media links with post cards, or with converted links where a post
// cannot be read, and to Discord message links with quote previews. Media is never
// downloaded or re-encoded: Discord loads the third-party URLs.

export type FixedMediaReplyHandler = (reply: Message, settings: ServerSettings) => Promise<void>;

export interface AutomaticMediaOptions {
	mediaLinks?: MediaLink[]; // default: the supported links in the message text
	messageLinks?: MessageLink[]; // Discord message links (see findMessageLinks)
	onConvertedReply?: FixedMediaReplyHandler; // adds WHTBA's reactions to a converted reply
	fetchPost?: (link: MediaLink) => Promise<Post | null>;
	resolvePreviews?: (message: Message, links: MessageLink[]) => Promise<MessagePreview[]>;
}

export interface AutomaticMediaResult {
	handled: boolean; // a reply was sent
	// The reply when it holds message link previews, so the caller can remove it if the
	// original message is deleted afterwards.
	previewReply?: Message;
}

const NOT_HANDLED: AutomaticMediaResult = { handled: false };

// The server's preview settings, or null when previews are off in this channel.
// Unavailable settings fall back to the defaults (all channels).
const loadSettings = async (message: Message, prisma: any) => {
	try {
		const record = await getServerSettings(message.guildId!, prisma);
		const server = record?.settings as ServerSettings | undefined;
		const preferences = mediaHelperSettings(server);
		return mediaEnabledInChannel(preferences, message.channelId) ? { server, preferences } : null;
	}
	catch (error) {
		console.warn('Media settings unavailable, using defaults:', error);
		return { server: undefined, preferences: defaultMediaHelperSettings as MediaHelperSettings };
	}
};

// True when the media-only rule will certainly delete this message: then no preview is
// sent. If another link might still keep it, the caller removes the preview later.
const certainlyDeleted = async (message: Message, prisma: any): Promise<boolean> => {
	try {
		const record = await getChannelSettings(message.channelId, prisma);
		return breaksMediaOnlyRule({
			textForbidden: Boolean(record?.settings?.isTextForbidden),
			hasAttachment: Boolean(message.attachments?.size),
			hasMediaPreview: hasOtherLinks(message.content),
		});
	}
	catch {
		return false;
	}
};

const previewsFor = async (message: Message, prisma: any, links: MessageLink[], preferences: MediaHelperSettings,
	resolve = resolveMessagePreviews): Promise<MessagePreview[]> => {
	if (!links.length || !messageLinksEnabled(preferences) || await certainlyDeleted(message, prisma)) return [];
	return resolve(message, links);
};

// Only converted replies receive WHTBA's own reactions, never ordinary bot messages.
const reactToConvertedReply = async (reply: Message, server: ServerSettings | undefined, channelId: string,
	onConvertedReply: FixedMediaReplyHandler | undefined) => {
	if (!onConvertedReply || server?.reactToBots !== true || !isReactionChannelAllowed(server, channelId)) return;
	try {
		await onConvertedReply(reply, server);
	}
	catch (error) {
		console.error('Failed to add reactions to converted reply:', error);
	}
};

const sendCards = async (message: Message, posts: Post[]): Promise<Message | undefined> => {
	if (!posts.length) return undefined;
	try {
		const ageLimited = 'nsfw' in message.channel && message.channel.nsfw === true;
		const card = await message.reply({
			...cardMessage(posts, !ageLimited),
			allowedMentions: { parse: [], repliedUser: false },
			failIfNotExists: false, // if the original is gone, the card is a message of its own
		} as MessageReplyOptions);
		void keepMedia(card, posts, !ageLimited).catch(error => console.error('Lasting media addresses:', error));
		return card;
	}
	catch (error) {
		console.warn('Post card could not be sent, sending the converted link instead: ' + describeError(error));
		return undefined;
	}
};

export const handleAutomaticMedia = async (message: Message, prisma: any, options: AutomaticMediaOptions = {}): Promise<AutomaticMediaResult> => {
	const mediaLinks = options.mediaLinks ?? findMediaLinks(message.content);
	const messageLinks = options.messageLinks ?? [];
	if (!message.guildId || message.author?.bot || (!mediaLinks.length && !messageLinks.length)) return NOT_HANDLED;
	const settings = await loadSettings(message, prisma);
	if (!settings) return NOT_HANDLED;
	const [previews, posts] = await Promise.all([
		previewsFor(message, prisma, messageLinks, settings.preferences, options.resolvePreviews),
		Promise.all(mediaLinks.map(link => (options.fetchPost ?? fetchPost)(link))),
	]);
	if (!mediaLinks.length && !previews.length) return NOT_HANDLED;
	const cards = await sendCards(message, posts.filter((post): post is Post => post !== null));
	// Discord allows no links with previews next to cards, so the rest is a second reply:
	// converted links first, then each message link (Discord renders it as "#channel ›")
	// with its preview below.
	const links = cards ? mediaLinks.filter((_link, i) => !posts[i]) : mediaLinks;
	const reply = links.length || previews.length ? await message.reply({
		content: [...links.map(proxyEmbedLine), ...previews.map(preview => preview.link.url)].join('\n\n'),
		embeds: previews.map(preview => preview.embed),
		allowedMentions: { parse: [], repliedUser: false },
	}) : undefined;
	// Message link previews have no original embed to replace and get no votes.
	if (mediaLinks.length) {
		const converted = [cards, links.length ? reply : undefined].filter((sent): sent is Message => sent !== undefined);
		// The suppression waits for the original preview to arrive; reactions do not wait for it.
		await Promise.all([
			suppressOriginalEmbeds(message),
			...converted.map(sent => reactToConvertedReply(sent, settings.server, message.channelId, options.onConvertedReply)),
		]);
	}
	return { handled: true, previewReply: previews.length ? reply : undefined };
};
