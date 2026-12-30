import { MessageCreateOptions } from 'discord.js';
import { linkLabel, literal } from './html';
import { CardIcon, icon } from './icons';
import { Post, PostStats, QuotedPost } from './posts';
import { SupportedSite } from './sites';

// Draws posts as Discord "Components V2" messages: one container per post with the
// author, text, playable media, counts and time. The installed discord.js version has
// no builders for these components, so the API objects are written out here.
// https://discord.com/developers/docs/components/reference

const COMPONENTS_V2 = 1 << 15; // message flag; such messages cannot have content or embeds
const SILENT = 1 << 12; // no push notification
const SECTION = 9, TEXT = 10, THUMBNAIL = 11, GALLERY = 12, SEPARATOR = 14, CONTAINER = 17;
const MAX_MESSAGE_TEXT = 4000;
const MAX_GALLERY_ITEMS = 10;
const FIXED_TEXT_RESERVE = 1000; // names, icons, counts and footer of one card
const MAX_NAME = 80;

const shorten = (text: string, max: number) =>
	text.length <= max ? text : text.slice(0, max - 1).replace(/[\\\ud800-\udbff]+$/, '') + '…';

// Formatted text is cut between two lines, so no bold or link marker stays open.
const shortenLines = (markdown: string, max: number) => {
	if (markdown.length <= max) return markdown;
	const end = markdown.lastIndexOf('\n', max - 2);
	return end > 0 ? markdown.slice(0, end).trimEnd() + '\n…' : shorten(literal(markdown), max);
};

const label = (name: string) => shorten(literal(name), MAX_NAME);
const linked = (name: string, url: string | undefined) => url ? '[' + linkLabel(label(name)) + '](' + url + ')' : label(name);

// ---------------------------------------------------------------------------
// What differs between the sites
// ---------------------------------------------------------------------------
interface CountStyle { shown: [keyof PostStats, CardIcon][]; gap: string; }
const DEFAULT_COUNTS: CountStyle = { shown: [['replies', 'reply'], ['reposts', 'repost'], ['likes', 'like'], ['views', 'view']], gap: '  ' };
const COUNTS: Partial<Record<SupportedSite, CountStyle>> = {
	tiktok: { shown: [['likes', 'heart'], ['replies', 'tiktok_comment'], ['reposts', 'tiktok_share']], gap: '  ' },
	instagram: { shown: [['likes', 'heart'], ['replies', 'bubble']], gap: ' ' },
	facebook: { shown: [['likes', 'thumb'], ['replies', 'comment']], gap: ' ' },
	threads: { shown: [['replies', 'threads_comment'], ['likes', 'threads_like']], gap: '  ' },
	pixiv: { shown: [['likes', 'pixiv_like'], ['bookmarks', 'pixiv_bookmark'], ['replies', 'pixiv_comment'], ['views', 'pixiv_view']], gap: '  ' },
	youtube: { shown: [['likes', 'thumb']], gap: ' ' },
	twitch: { shown: [], gap: '' }, // in the footer
};

const counts = ({ platform, stats }: Post) => {
	if (platform === 'reddit') {
		return [
			...stats.likes ? [icon('upvote') + ' ' + stats.likes + ' upvotes'] : [],
			...stats.replies ? [icon('comment') + ' ' + stats.replies + ' comments'] : [],
		].join(' • ');
	}
	const { shown, gap } = COUNTS[platform] ?? DEFAULT_COUNTS;
	const values = shown.filter(([key]) => stats[key] !== undefined).map(([key, name]) => icon(name) + ' ' + stats[key]);
	return values.length ? '-# ' + values.join(gap) : '';
};

// "Name (@user)" with the handle linked; the brackets are not bold.
const nameAndHandle = (author: string | undefined, handle: string | undefined, url: string | undefined) =>
	author ? '**' + label(author) + '**' + (handle ? ' (**' + linked(handle, url) + '**)' : '') : '**' + linked(handle ?? '', url) + '**';

const heading = ({ platform, author, handle, authorUrl, verified }: Post) => {
	if (platform === 'reddit' && handle) return '**' + label(handle) + '** • Posted by ' + label(author ?? '');
	const name = !author || !handle || author === handle ? '**' + linked(handle ?? author ?? '', authorUrl) + '**'
		: platform === 'x' ? '**' + label(author) + ' (' + linked(handle, authorUrl) + ')**'
			: nameAndHandle(author, handle, authorUrl);
	return name + (verified ? ' ' + icon('verified') : platform === 'tumblr' ? ' ' + icon('reblog') : '');
};

const footer = ({ platform, stats, clippedBy, createdAt, url, translatedFrom }: Post) => '-# ' + [
	icon(platform as CardIcon),
	...platform === 'twitch' ? [
		...stats.views ? [stats.views + ' Views'] : [],
		...clippedBy ? ['Clipped by ' + label(clippedBy)] : [],
	] : createdAt ? ['<t:' + createdAt + (platform === 'pixiv' ? ':D>' : ':R>')] : [],
	'[Link](' + url + ')',
	...translatedFrom ? ['Translated from ' + translatedFrom] : [],
].join(' • ');

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------
const text = (content: string) => ({ type: TEXT, content });

// Texts with a picture at their right.
const section = (contents: string[], picture: string | undefined) => picture
	? [{ type: SECTION, components: contents.map(text), accessory: { type: THUMBNAIL, media: { url: picture } } }]
	: contents.map(text);

const gallery = (media: string[], spoiler: boolean) => media.length
	? [{ type: GALLERY, items: media.slice(0, MAX_GALLERY_ITEMS).map(url => ({ media: { url }, spoiler })) }] : [];

const quoteSection = (quote: QuotedPost, maxText: number, spoiler: boolean) => {
	const source = (quote.url ? '[Quote](' + quote.url + ')' : 'Quote') + ' from ' +
		nameAndHandle(quote.author, quote.handle, quote.authorUrl);
	return [
		{ type: SEPARATOR, divider: true, spacing: 2 },
		// ">>>" quotes everything after it.
		...section(['>>> ' + source + (quote.text ? '\n\n' + shorten(literal(quote.text), maxText) : '')], quote.avatar),
		...gallery(quote.media, spoiler),
	];
};

const noteSection = (content: string) => [
	{ type: SEPARATOR, divider: true, spacing: 2 },
	text('>>> **Community Note**\n\n' + content),
];

const card = (post: Post, maxText: number, hideSensitive: boolean) => {
	const { communityNote } = post;
	const maxNote = Math.max(150, Math.floor((maxText - FIXED_TEXT_RESERVE) / 2));
	const note = !communityNote ? '' : communityNote.markdown.length <= maxNote ? communityNote.markdown : shorten(literal(communityNote.text), maxNote);
	const available = Math.max(200, maxText - FIXED_TEXT_RESERVE - note.length);
	const half = Math.floor(available / 2);
	const spoiler = hideSensitive && post.sensitive === true;
	const title = post.title ? shorten(literal(post.title), Math.min(300, half)) : '';
	const body = post.markdown ? shortenLines(post.markdown, available)
		: post.text ? shorten(literal(post.text), post.quote || post.title ? half : available) : '';
	const main = (post.platform === 'pixiv'
		? [[heading(post), title && '**' + title + '**', body].filter(Boolean).join('\n\n')]
		: [heading(post), title && '## ' + title, post.markdown ? '' : body]).filter(Boolean);
	const tags = (post.tags ?? []).map(tag => '#' + literal(tag)).join(' ');
	const stats = counts(post);
	return {
		type: CONTAINER,
		components: [
			...section(main, post.avatar),
			...post.markdown ? [text(body)] : [],
			...gallery(post.media, spoiler),
			...note ? noteSection(note) : [],
			...post.quote ? quoteSection(post.quote, half, spoiler) : [],
			...tags ? [text('-# ' + shorten(tags, 200))] : [],
			...stats ? [text(stats)] : [],
			text(footer(post)),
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
