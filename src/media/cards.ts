import { MessageReplyOptions } from 'discord.js';
import { SupportedSite } from './sites';
import { Post, PostStats, QuotedPost } from './posts';

// Draws posts as Discord "Components V2" messages: one container per post with the
// author, text, playable media, counts and time. The installed discord.js version has
// no builders for these components, so the API objects are written out here.
// https://discord.com/developers/docs/components/reference

const COMPONENTS_V2 = 1 << 15; // message flag; such messages cannot have content or embeds
const SECTION = 9, TEXT = 10, THUMBNAIL = 11, GALLERY = 12, CONTAINER = 17;
const MAX_MESSAGE_TEXT = 4000;
const MAX_GALLERY_ITEMS = 10;
const FIXED_TEXT_RESERVE = 700; // names, counts and footer of one card
const MAX_NAME = 80;

const SITE_NAMES: Partial<Record<SupportedSite, string>> = {
	x: 'X', reddit: 'Reddit', tiktok: 'TikTok', instagram: 'Instagram', bluesky: 'Bluesky', twitch: 'Twitch', facebook: 'Facebook',
};
const STAT_LABELS: [keyof PostStats, string][] = [['replies', '💬'], ['reposts', '🔁'], ['likes', '❤️'], ['views', '📊']];

// Post text is shown literally: no formatting, mentions or links with a false label.
const literal = (text: string) => text.split(/(https?:\/\/[^\s)\]]+)/).map((part, i) => i % 2 ? part : part
	.replace(/[\\*_~`|[\]<>]/g, '\\$&')
	.replace(/^(\s*)([#-])/gm, '$1\\$2')).join('');

const shorten = (text: string, max: number) =>
	text.length <= max ? text : text.slice(0, max - 1).replace(/[\\\ud800-\udbff]+$/, '') + '…';

const name = (author: string | undefined, handle: string | undefined, url?: string) => {
	const who = shorten(literal(author ?? ''), MAX_NAME);
	if (!handle || handle === author) return '**' + who + '**';
	const label = shorten(literal(handle), MAX_NAME);
	return '**' + who + ' (' + (url ? '[' + label + '](' + url + ')' : label) + ')**';
};

const quoteText = (quote: QuotedPost, max: number) => {
	const body = shorten(literal(quote.text ?? ''), max);
	return [name(quote.author, quote.handle), ...body ? body.split('\n') : []].map(line => '> ' + line).join('\n');
};

const text = (content: string) => ({ type: TEXT, content });

const card = (post: Post, maxText: number) => {
	const available = Math.max(200, maxText - FIXED_TEXT_RESERVE);
	const half = Math.floor(available / 2);
	const main = [
		name(post.author, post.handle, post.authorUrl),
		...post.title ? ['**' + shorten(literal(post.title), Math.min(300, half)) + '**'] : [],
		...post.text ? [shorten(literal(post.text), post.quote || post.title ? half : available)] : [],
		// Every quoted line gains "> ", so its share is kept smaller.
		...post.quote ? [shorten(quoteText(post.quote, Math.floor(half / 2)), half)] : [],
	].join('\n');
	const stats = STAT_LABELS.filter(([key]) => post.stats[key] !== undefined)
		.map(([key, icon]) => (key === 'likes' && post.platform === 'reddit' ? '⬆️' : icon) + ' ' + post.stats[key]).join('  ');
	const footer = [
		SITE_NAMES[post.platform] ?? post.platform,
		...post.createdAt ? ['<t:' + post.createdAt + ':R>'] : [],
		'[Link](' + post.url + ')',
	].join(' • ');
	return {
		type: CONTAINER,
		components: [
			post.avatar ? { type: SECTION, components: [text(main)], accessory: { type: THUMBNAIL, media: { url: post.avatar } } } : text(main),
			...post.media.length ? [{ type: GALLERY, items: post.media.slice(0, MAX_GALLERY_ITEMS).map(url => ({ media: { url } })) }] : [],
			// Separate blocks: Discord leaves a gap between them.
			...stats ? [text(stats)] : [],
			text(footer),
		],
	};
};

export const cardMessage = (posts: Post[]): MessageReplyOptions => ({
	flags: COMPONENTS_V2 as MessageReplyOptions['flags'],
	// toJSON keeps discord.js from treating the containers as button rows.
	components: posts.map(post => ({ toJSON: () => card(post, Math.floor(MAX_MESSAGE_TEXT / posts.length)) })) as unknown as MessageReplyOptions['components'],
	allowedMentions: { parse: [], repliedUser: false },
});

// The bot sends no other Components V2 messages, so its cards are known by the flag.
export const isCardMessage = (message: { flags?: { bitfield: unknown } | null }): boolean =>
	Boolean(Number(message.flags?.bitfield ?? 0) & COMPONENTS_V2);
