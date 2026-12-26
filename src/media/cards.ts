import { MessageCreateOptions } from 'discord.js';
import { CardIcon, icon } from './icons';
import { Post, PostStats, QuotedPost } from './posts';

// Draws posts as Discord "Components V2" messages: one container per post with the
// author, text, playable media, counts and time. The installed discord.js version has
// no builders for these components, so the API objects are written out here.
// https://discord.com/developers/docs/components/reference

const COMPONENTS_V2 = 1 << 15; // message flag; such messages cannot have content or embeds
const SILENT = 1 << 12; // no push notification
const SECTION = 9, TEXT = 10, THUMBNAIL = 11, GALLERY = 12, CONTAINER = 17;
const MAX_MESSAGE_TEXT = 4000;
const MAX_GALLERY_ITEMS = 10;
const FIXED_TEXT_RESERVE = 900; // names, icons, counts and footer of one card
const MAX_NAME = 80;

// Post text is shown literally: no formatting, mentions or links with a false label.
const literal = (text: string) => text.split(/(https?:\/\/[^\s)\]]+)/).map((part, i) => i % 2 ? part : part
	.replace(/[\\*_~`|[\]<>]/g, '\\$&')
	.replace(/^(\s*)([#-])/gm, '$1\\$2')).join('');

const shorten = (text: string, max: number) =>
	text.length <= max ? text : text.slice(0, max - 1).replace(/[\\\ud800-\udbff]+$/, '') + '…';

const label = (name: string) => shorten(literal(name), MAX_NAME);
const linked = (name: string, url: string | undefined) => url ? '[' + label(name) + '](' + url + ')' : label(name);

const heading = ({ platform, author, handle, authorUrl }: Partial<Post>) => {
	if (platform === 'reddit' && handle) return '**' + label(handle) + '** • Posted by ' + label(author ?? '');
	if (author && handle && author !== handle) return '**' + label(author) + ' (' + linked(handle, authorUrl) + ')**';
	return '**' + linked(handle ?? author ?? '', authorUrl) + '**';
};

const quoteText = (quote: QuotedPost, max: number) => {
	const body = shorten(literal(quote.text ?? ''), max);
	return [heading(quote), ...body ? body.split('\n') : []].map(line => '> ' + line).join('\n');
};

const COUNTS: [keyof PostStats, CardIcon][] = [['replies', 'reply'], ['reposts', 'repost'], ['likes', 'like'], ['views', 'view']];
const counts = ({ platform, stats }: Post) => {
	if (platform === 'reddit') {
		return [
			...stats.likes ? [icon('upvote') + ' ' + stats.likes + ' upvotes'] : [],
			...stats.replies ? [icon('comment') + ' ' + stats.replies + ' comments'] : [],
		].join(' • ');
	}
	if (platform === 'instagram') {
		return stats.likes || stats.replies ? '-# ' + [
			...stats.likes ? [icon('heart') + ' ' + stats.likes] : [],
			...stats.replies ? [icon('bubble') + ' ' + stats.replies] : [],
		].join(' ') : '';
	}
	const shown = COUNTS.filter(([key]) => stats[key] !== undefined).map(([key, name]) => icon(name) + ' ' + stats[key]);
	return shown.length ? '-# ' + shown.join('  ') : '';
};

const text = (content: string) => ({ type: TEXT, content });

const card = (post: Post, maxText: number, hideSensitive: boolean) => {
	const available = Math.max(200, maxText - FIXED_TEXT_RESERVE);
	const half = Math.floor(available / 2);
	const main = [
		heading(post),
		...post.title ? ['## ' + shorten(literal(post.title), Math.min(300, half))] : [],
		// Discord allows three texts next to a picture, so a quote is added to the post text.
		[
			...post.text ? [shorten(literal(post.text), post.quote || post.title ? half : available)] : [],
			// Every quoted line gains "> ", so its share is kept smaller.
			...post.quote ? [shorten(quoteText(post.quote, Math.floor(half / 2)), half)] : [],
		].join('\n'),
	].filter(Boolean).map(text);
	const stats = counts(post);
	const footer = '-# ' + [
		icon(post.platform as CardIcon),
		...post.createdAt ? ['<t:' + post.createdAt + ':R>'] : [],
		'[Link](' + post.url + ')',
	].join(' • ');
	return {
		type: CONTAINER,
		components: [
			...post.avatar ? [{ type: SECTION, components: main, accessory: { type: THUMBNAIL, media: { url: post.avatar } } }] : main,
			...post.media.length ? [{ type: GALLERY, items: post.media.slice(0, MAX_GALLERY_ITEMS)
				.map(url => ({ media: { url }, spoiler: hideSensitive && post.sensitive === true })) }] : [],
			...stats ? [text(stats)] : [],
			text(footer),
		],
	};
};

// hideSensitive: cover adult pictures and videos, for channels without an age limit.
export const cardMessage = (posts: Post[], hideSensitive = true): MessageCreateOptions => ({
	flags: (COMPONENTS_V2 | SILENT) as MessageCreateOptions['flags'],
	// toJSON keeps discord.js from treating the containers as button rows.
	components: posts.map(post => ({ toJSON: () => card(post, Math.floor(MAX_MESSAGE_TEXT / posts.length), hideSensitive) })) as unknown as MessageCreateOptions['components'],
	allowedMentions: { parse: [] },
});

// The bot sends no other Components V2 messages, so its cards are known by the flag.
export const isCardMessage = (message: { flags?: { bitfield: unknown } | null }): boolean =>
	Boolean(Number(message.flags?.bitfield ?? 0) & COMPONENTS_V2);
