import { describeError } from '../shared/discord';
import { MediaLink, SupportedSite } from './sites';

// Reads the post behind a converted link, so it can be shown as a card (see cards.ts).
// X has a data API; the other sites are read from the converter page the bot links to,
// the same page Discord would build its preview from. Any problem gives null and the
// caller falls back to the plain converted link.

export interface PostStats { replies?: string; reposts?: string; likes?: string; views?: string; }

export interface QuotedPost { author: string; handle?: string; text?: string; }

export interface Post {
	platform: SupportedSite;
	url: string; // the original post
	author?: string;
	handle?: string; // "@user", or "r/subreddit" on Reddit
	authorUrl?: string;
	avatar?: string;
	title?: string;
	text?: string;
	quote?: QuotedPost;
	media: string[]; // image and video URLs
	stats: PostStats;
	createdAt?: number; // Unix seconds
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 6000;
const MAX_REDIRECTS = 3;
// Converters only serve post data to link-preview crawlers.
const PREVIEW_AGENT = 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)';

// Hosts the bot may read per site. Pages can redirect or refer to other addresses;
// those are followed only within this list.
const PAGE_HOSTS: Partial<Record<SupportedSite, string[]>> = {
	reddit: ['vxreddit.com'],
	tiktok: ['tnktok.com', 'vm.tnktok.com', 'vt.tnktok.com'],
	instagram: ['zzinstagram.com', 'fxig.seria.moe'],
	bluesky: ['bskye.app'],
	twitch: ['fxtwitch.seria.moe'],
	facebook: ['facebed.seria.moe'],
};

const request = async (fetcher: Fetch, start: string, hosts: string[]): Promise<Response | null> => {
	let url = new URL(start);
	const signal = AbortSignal.timeout(TIMEOUT_MS);
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		if (url.protocol !== 'https:' || !hosts.includes(url.hostname)) return null;
		const response = await fetcher(url.toString(), { headers: { 'User-Agent': PREVIEW_AGENT }, redirect: 'manual', signal });
		const location = response.headers.get('location');
		if (response.status < 300 || response.status >= 400 || !location) return response.ok ? response : null;
		url = new URL(location, url);
	}
	return null;
};

// ---------------------------------------------------------------------------
// X
// ---------------------------------------------------------------------------
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const count = (value: unknown) => typeof value === 'number' ? compact.format(value) : undefined;
const mediaOf = (tweet: any): string[] => (tweet?.media?.all ?? []).map((item: any) => item?.url).filter(Boolean);

const fetchTweet = async (link: MediaLink, fetcher: Fetch): Promise<Post | null> => {
	const id = /\/status\/(\d+)/.exec(new URL(link.original).pathname)?.[1];
	const response = id && await request(fetcher, 'https://api.fxtwitter.com/status/' + id, ['api.fxtwitter.com']);
	const tweet = response ? (await response.json())?.tweet : null;
	// Polls and articles are only shown in full by the converted link.
	if (!tweet?.author || tweet.poll || tweet.article) return null;
	const quote = tweet.quote;
	const own = mediaOf(tweet);
	return {
		platform: 'x',
		url: tweet.url ?? link.original,
		author: tweet.author.name,
		handle: '@' + tweet.author.screen_name,
		authorUrl: tweet.author.url,
		avatar: tweet.author.avatar_url ?? undefined,
		text: tweet.text,
		quote: quote?.author ? { author: quote.author.name, handle: '@' + quote.author.screen_name, text: quote.text } : undefined,
		media: own.length ? own : mediaOf(quote),
		stats: { replies: count(tweet.replies), reposts: count(tweet.retweets), likes: count(tweet.likes), views: count(tweet.views) },
		createdAt: tweet.created_timestamp,
	};
};

// ---------------------------------------------------------------------------
// Converter pages
// ---------------------------------------------------------------------------
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ' };
const decodeHtml = (text: string) => text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w+));/gi, (whole, hex, dec, name) => {
	if (name) return ENTITIES[name.toLowerCase()] ?? whole;
	const code = hex ? parseInt(hex, 16) : Number(dec);
	return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});

const TAG = /<(meta|link)\s((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const ATTRIBUTE = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

const parsePage = (html: string) => {
	const meta = new Map<string, string[]>();
	const links = new Map<string, string>(); // type → href of <link rel="alternate">
	for (const [, tag, body] of html.matchAll(TAG)) {
		const attributes: Record<string, string> = {};
		for (const [, name, double, single] of body.matchAll(ATTRIBUTE)) attributes[name.toLowerCase()] = decodeHtml(double ?? single ?? '');
		if (tag.toLowerCase() === 'link') {
			if (attributes.type && attributes.href) links.set(attributes.type, attributes.href);
			continue;
		}
		const key = attributes.property ?? attributes.name;
		if (key && attributes.content?.trim()) meta.set(key, [...meta.get(key) ?? [], attributes.content.trim()]);
	}
	return { all: (key: string) => meta.get(key) ?? [], first: (key: string) => meta.get(key)?.[0], links };
};

const STAT_ICONS: [keyof PostStats, RegExp][] = [
	['replies', /💬\s*([\d.,]+[KMB]?)/iu],
	['reposts', /🔁\s*([\d.,]+[KMB]?)/iu],
	['likes', /(?:❤️?|⬆️?)\s*([\d.,]+[KMB]?)/iu],
	['views', /👁️?\s*(?:Views:\s*)?([\d.,]+[KMB]?)/iu],
];
const parseStats = (text: string): PostStats => {
	const stats: PostStats = {};
	for (const [key, pattern] of STAT_ICONS) {
		const value = pattern.exec(text)?.[1];
		if (value) stats[key] = /^\d+$/.test(value) ? compact.format(Number(value)) : value;
	}
	return stats;
};

// The oEmbed address carries counts and names in its query, sometimes encoded twice.
const oembedParams = (href: string | undefined): Record<string, string> => {
	if (!href) return {};
	return Object.fromEntries([...new URL(href).searchParams].map(([key, value]) => {
		try { return [key, decodeURIComponent(value)]; }
		catch { return [key, value]; }
	}));
};

const splitName = (name: string | undefined) => {
	const match = /^(.*?)\s*\((@[^()\s]+)\)$/s.exec(name ?? '');
	return match ? { author: match[1] || match[2], handle: match[2] } : { author: name, handle: undefined };
};

interface PageData { page: ReturnType<typeof parsePage>; html: string; status: any; oembed: Record<string, string>; }

// What differs between the sites; the rest is filled in by fetchPage.
const readers: Partial<Record<SupportedSite, (data: PageData) => Partial<Post> | null>> = {
	reddit: ({ page }) => {
		const [, author, handle] = /^(u\/\S+) on (r\/\S+)/.exec(page.first('og:site_name') ?? '') ?? [];
		return author ? {
			author, handle, authorUrl: 'https://www.reddit.com/' + handle,
			title: page.first('og:title'), text: page.first('og:description'),
		} : null;
	},
	tiktok: ({ page }) => ({ ...splitName(page.first('og:title')), text: page.first('og:description') }),
	bluesky: ({ page }) => ({ ...splitName(page.first('twitter:title')), text: page.first('og:description') }),
	// Without the post record only the first picture of an album is known.
	instagram: ({ page, status, oembed }) => page.links.has('application/activity+json') && !status ? null : {
		author: oembed.username, handle: oembed.username ? '@' + oembed.username : undefined,
		authorUrl: oembed.username ? 'https://www.instagram.com/' + oembed.username : undefined,
		text: page.first('og:description') ?? oembed.desc,
	},
	facebook: ({ page }) => ({ author: page.first('og:title'), text: page.first('og:description') }),
	twitch: ({ page, html }) => {
		const [, author, title] = /^(.+?) - (.+)$/s.exec(page.first('og:title') ?? '') ?? [];
		const video = /"url":"https?:(\/\/fxtwitch\.seria\.moe\/m\/[^"\\]+)"/.exec(html)?.[1];
		return author ? {
			author, title, media: video ? ['https:' + video] : undefined,
			avatar: /"accessory":\{"type":11,"media":\{"url":"(https:[^"\\]+)"/.exec(html)?.[1],
			createdAt: Number(/(?:<|\\u003c)t:(\d+):/.exec(html)?.[1]) || undefined,
		} : null;
	},
};
const NEEDS_MEDIA = new Set<SupportedSite>(['tiktok', 'instagram', 'facebook', 'twitch']);

const fetchPage = async (link: MediaLink, fetcher: Fetch): Promise<Post | null> => {
	const hosts = PAGE_HOSTS[link.platform];
	const reader = readers[link.platform];
	if (!hosts || !reader || !hosts.includes(new URL(link.fixed).hostname)) return null;
	const response = await request(fetcher, link.fixed, hosts);
	if (!response) return null;
	const html = await response.text();
	const page = parsePage(html);
	// Some converters also publish the post as a Mastodon-style record with the
	// author's picture, the date and every picture of an album.
	const record = page.links.get('application/activity+json');
	const status = record ? await request(fetcher, record, hosts)
		.then(async found => found ? await found.json() : null).catch(() => null) : null;
	const oembed = oembedParams(page.links.get('application/json+oembed'));
	const details = reader({ page, html, status, oembed });
	if (!details) return null;

	const account = status?.account;
	const attachments: string[] = (status?.media_attachments ?? []).map((item: any) => item?.url).filter(Boolean);
	const videos = page.all('og:video');
	const media = details.media ?? (videos.length ? videos.slice(0, 1) : attachments.length ? attachments : page.all('og:image'));
	const post: Post = {
		platform: link.platform,
		url: link.original.split(/[?#]/)[0],
		...details,
		author: account?.display_name || details.author,
		handle: account?.username ? '@' + account.username : details.handle,
		authorUrl: account?.url ?? details.authorUrl,
		avatar: account?.avatar ?? details.avatar,
		createdAt: details.createdAt ?? (Math.floor(Date.parse(status?.created_at) / 1000) || undefined),
		media: [...new Set(media)],
		stats: parseStats([page.first('og:site_name'), status?.content, oembed.provider, oembed.likescomments].filter(Boolean).join('\n')),
	};
	// facebook.com/watch?v=<id>: the parameter is the post itself.
	if (link.platform === 'facebook') post.url = page.first('og:url') ?? link.original;
	if (NEEDS_MEDIA.has(link.platform) ? !post.media.length : !post.text && !post.title && !post.media.length) return null;
	return post.author ? post : null;
};

export const fetchPost = async (link: MediaLink, fetcher: Fetch = fetch): Promise<Post | null> => {
	try {
		return await (link.platform === 'x' ? fetchTweet : fetchPage)(link, fetcher);
	}
	catch (error) {
		console.warn('Post data unavailable, sending the converted link instead (' + link.platform + '): ' + describeError(error));
		return null;
	}
};
