import { describeError } from '../shared/discord';
import { MediaLink, SupportedSite } from './sites';

// Reads the post behind a link, so it can be shown as a card (see cards.ts). X, Bluesky
// and YouTube give the data themselves; the other sites are read from the converter page
// the bot links to, the same page Discord would build its preview from. Any problem gives
// null and the caller falls back to the plain converted link.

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
	sensitive?: boolean; // adult content
	stats: PostStats;
	createdAt?: number; // Unix seconds
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 6000;
const MAX_REDIRECTS = 3;
// Converters only serve post data to link-preview crawlers.
const PREVIEW_AGENT = 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)';

// Pages can redirect or refer to other addresses; only the hosts named by the caller are
// ever requested. Returns null for anything but a successful response.
type Get = (url: string, hosts: string[]) => Promise<Response | null>;
const getter = (fetcher: Fetch): Get => {
	const signal = AbortSignal.timeout(TIMEOUT_MS);
	return async (start, hosts) => {
		let url = new URL(start);
		for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
			if (url.protocol !== 'https:' || !hosts.includes(url.hostname)) return null;
			const response = await fetcher(url.toString(), {
				// The cookie answers YouTube's consent page, shown in some countries.
				headers: { 'User-Agent': PREVIEW_AGENT, ...url.hostname === 'www.youtube.com' ? { Cookie: 'SOCS=CAI' } : {} },
				redirect: 'manual', signal,
			});
			const location = response.headers.get('location');
			if (response.status < 300 || response.status >= 400 || !location) return response.ok ? response : null;
			url = new URL(location, url);
		}
		return null;
	};
};

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const count = (value: unknown) => typeof value === 'number' ? compact.format(value) : undefined;
// "14497" and "3,401" become "14.5K" and "3.4K"; "35.5K" stays.
const shortCount = (value: string) => /^\d[\d,]*$/.test(value) ? compact.format(Number(value.replace(/,/g, ''))) : value;
const seconds = (date: unknown) => Math.floor(Date.parse(String(date)) / 1000) || undefined;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ' };
const decodeHtml = (text: string) => text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w+));/gi, (whole, hex, dec, name) => {
	if (name) return ENTITIES[name.toLowerCase()] ?? whole;
	const code = hex ? parseInt(hex, 16) : Number(dec);
	return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});
const htmlToText = (html: string) => decodeHtml(html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')).trim();

const STAT_ICONS: [keyof PostStats, RegExp][] = [
	['replies', /💬\s*(\d[\d.,]*[KMB]?)/iu],
	['reposts', /🔁\s*(\d[\d.,]*[KMB]?)/iu],
	['likes', /(?:❤️?|⬆️?)\s*(\d[\d.,]*[KMB]?)/iu],
	['views', /👁️?\s*(?:Views:\s*)?(\d[\d.,]*[KMB]?)/iu],
];
const parseStats = (...sources: (string | undefined)[]): PostStats => {
	const text = sources.filter(Boolean).join('\n');
	const stats: PostStats = {};
	for (const [key, pattern] of STAT_ICONS) {
		const value = pattern.exec(text)?.[1];
		if (value) stats[key] = shortCount(value);
	}
	return stats;
};

// Instagram and Threads IDs hold the upload time: milliseconds since their own epoch.
const ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const timeFromShortcode = (code: string | undefined) => {
	if (!code || !/^[\w-]{9,11}$/.test(code)) return undefined;
	const id = [...code].reduce((total, char) => total * 64n + BigInt(ID_ALPHABET.indexOf(char)), 0n);
	return Number(((id >> 23n) + 1314220021721n) / 1000n);
};

const splitName = (name: string | undefined) => {
	const match = /^(.*?)\s*\((@[^()\s]+)\)$/s.exec(name ?? '');
	return match ? { author: match[1] || match[2], handle: match[2] } : { author: name, handle: undefined };
};

// ---------------------------------------------------------------------------
// Converter pages
// ---------------------------------------------------------------------------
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
	return {
		html,
		all: (key: string) => meta.get(key) ?? [],
		first: (key: string) => meta.get(key)?.[0],
		record: links.get('application/activity+json'), // the post as a Mastodon-style record
		// The oEmbed address carries counts and names in its query, sometimes encoded twice.
		oembed: (name: string) => {
			const href = links.get('application/json+oembed');
			const value = href ? new URL(href).searchParams.get(name) ?? undefined : undefined;
			try { return value && decodeURIComponent(value); }
			catch { return value; }
		},
	};
};
type Page = ReturnType<typeof parsePage>;

const getPage = async (get: Get, url: string, hosts: string[]): Promise<Page | null> => {
	const response = await get(url, hosts);
	return response && parsePage(await response.text());
};
const getJson = async (get: Get, url: string | undefined, hosts: string[]): Promise<any> => {
	const response = url ? await get(url, hosts).catch(() => null) : null;
	return response ? response.json().catch(() => null) : null;
};
const attachmentsOf = (status: any): string[] => (status?.media_attachments ?? []).map((item: any) => item?.url).filter(Boolean);
const pageMedia = (page: Page) => page.first('og:video') ? [page.first('og:video')!] : page.all('og:image');
const lastSegment = (link: MediaLink) => new URL(link.original).pathname.split('/').filter(Boolean).at(-1);

// ---------------------------------------------------------------------------
// Sites
// ---------------------------------------------------------------------------
type PostData = Omit<Post, 'platform' | 'url' | 'stats'> & { url?: string; stats?: PostStats };
type Reader = (link: MediaLink, get: Get) => Promise<PostData | null>;

const tweetMedia = (tweet: any): string[] => (tweet?.media?.all ?? []).map((item: any) => item?.url).filter(Boolean);

const readX: Reader = async (link, get) => {
	const id = /\/status\/(\d+)/.exec(new URL(link.original).pathname)?.[1];
	const tweet = (await getJson(get, 'https://api.fxtwitter.com/status/' + id, ['api.fxtwitter.com']))?.tweet;
	// Polls and articles are only shown in full by the converted link.
	if (!tweet?.author || tweet.poll || tweet.article) return null;
	const quote = tweet.quote;
	const own = tweetMedia(tweet);
	return {
		url: tweet.url,
		author: tweet.author.name,
		handle: '@' + tweet.author.screen_name,
		authorUrl: tweet.author.url,
		avatar: tweet.author.avatar_url ?? undefined,
		text: tweet.text,
		quote: quote?.author ? { author: quote.author.name, handle: '@' + quote.author.screen_name, text: quote.text } : undefined,
		media: own.length ? own : tweetMedia(quote),
		sensitive: Boolean(tweet.possibly_sensitive),
		stats: { replies: count(tweet.replies), reposts: count(tweet.retweets), likes: count(tweet.likes), views: count(tweet.views) },
		createdAt: tweet.created_timestamp,
	};
};

// Bluesky videos are served by the server that hosts the account.
const blueskyVideo = async (did: string, cid: string, get: Get): Promise<string> => {
	const account = did.startsWith('did:plc:') ? await getJson(get, 'https://plc.directory/' + did, ['plc.directory']) : null;
	const server = (account?.service ?? []).find((service: any) => service?.id === '#atproto_pds')?.serviceEndpoint;
	return (/^https:\/\/[\w.-]+$/.test(server) ? server : 'https://bsky.social') +
		`/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(did)}&cid=${cid}`;
};

const ADULT_LABELS = ['porn', 'sexual', 'nudity', 'graphic-media'];

const readBluesky: Reader = async (link, get) => {
	const [, actor, id] = /^\/profile\/([^/]+)\/post\/([^/]+)/.exec(decodeURIComponent(new URL(link.original).pathname)) ?? [];
	const uri = encodeURIComponent(`at://${actor}/app.bsky.feed.post/${id}`);
	const post = (await getJson(get, 'https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?depth=0&parentHeight=0&uri=' + uri,
		['public.api.bsky.app']))?.thread?.post;
	if (!post?.author) return null;
	const { author, record, embed } = post;
	const media = embed?.media ?? embed;
	const quoted = embed?.record?.record ?? embed?.record;
	const external: string | undefined = media?.external?.uri;
	const isGif = external !== undefined && /\.gif(?:\?|$)/i.test(external);
	return {
		author: author.displayName || author.handle,
		handle: '@' + author.handle,
		authorUrl: 'https://bsky.app/profile/' + author.handle,
		avatar: author.avatar,
		// Bluesky shortens links in the text; the link card has the full address.
		text: [record?.text, external && !isGif && !record?.text?.includes(external) ? external : ''].filter(Boolean).join('\n'),
		quote: quoted?.author && quoted.value ? {
			author: quoted.author.displayName || quoted.author.handle, handle: '@' + quoted.author.handle, text: quoted.value.text,
		} : undefined,
		media: media?.playlist && media.cid
			? [await blueskyVideo(author.did, media.cid, get)]
			: isGif ? [external!] : (media?.images ?? []).map((image: any) => image.fullsize),
		sensitive: (post.labels ?? []).some((label: any) => ADULT_LABELS.includes(label.val)),
		stats: { replies: count(post.replyCount), reposts: count(post.repostCount), likes: count(post.likeCount) },
		createdAt: seconds(record?.createdAt),
	};
};

const readReddit: Reader = async (link, get) => {
	const page = await getPage(get, link.fixed, ['vxreddit.com']);
	const site = page?.first('og:site_name');
	const [, author, handle] = /^(u\/\S+) on (\S+)/.exec(site ?? '') ?? [];
	return page && author ? {
		author, handle, title: page.first('og:title'), text: page.first('og:description'),
		media: pageMedia(page), stats: parseStats(site),
	} : null;
};

const TIKTOK_HOSTS = ['tnktok.com', 'vm.tnktok.com', 'vt.tnktok.com'];
const readTikTok: Reader = async (link, get) => {
	const page = await getPage(get, link.fixed, TIKTOK_HOSTS);
	if (!page) return null;
	const status = await getJson(get, page.record, TIKTOK_HOSTS);
	const account = status?.account;
	const media = page.first('og:video') ? pageMedia(page) : attachmentsOf(status);
	const name = splitName(page.first('og:title'));
	return media.length ? {
		author: account?.display_name || name.author,
		handle: account?.username ? '@' + account.username : name.handle,
		authorUrl: account?.url, avatar: account?.avatar,
		text: page.first('og:description'), media,
		stats: parseStats(status?.content), createdAt: seconds(status?.created_at),
	} : null;
};

// The converter link answers from one of two services at random. One knows the author and
// the text, the other every item of an album, so both are asked. The second one's record
// has placeholders for the author, counts and date ("NOT_SET", 0, now): not used.
const readInstagram: Reader = async (link, get) => {
	const { pathname } = new URL(link.fixed);
	const [details, album] = await Promise.all([
		getPage(get, 'https://eeinstagram.com' + pathname, ['eeinstagram.com']).catch(() => null),
		getPage(get, 'https://fxig.seria.moe' + pathname, ['fxig.seria.moe']).catch(() => null),
	]);
	const handle = details?.first('twitter:title');
	if (!details || !handle || !/^@[\w.]+$/.test(handle)) return null;
	const items = attachmentsOf(await getJson(get, album?.record, ['fxig.seria.moe']));
	const video = details.first('og:video');
	const isReel = /^\/(?:reels?|tv)\//.test(pathname);
	// Without its record, an album would silently lose all but one item.
	const media = items.length ? items : album?.first('og:video') ? pageMedia(album)
		: isReel && video ? [new URL(video, 'https://eeinstagram.com').toString()] : [];
	return media.length ? {
		handle, authorUrl: 'https://www.instagram.com/' + handle.slice(1) + '/',
		text: details.first('og:description'), media, createdAt: timeFromShortcode(lastSegment(link)),
	} : null;
};

const readThreads: Reader = async (link, get) => {
	const page = await getPage(get, link.fixed, ['fixthreads.seria.moe']);
	const handle = /^(@[\w.]+)/.exec(page?.first('og:title') ?? '')?.[1];
	if (!page || !handle) return null;
	// The page's picture is the profile picture when the post has no media.
	const hasMedia = page.first('twitter:card') !== 'summary';
	const text = page.first('og:description');
	return text || hasMedia ? {
		handle, authorUrl: 'https://www.threads.com/' + handle,
		avatar: hasMedia ? undefined : page.first('og:image'),
		text, media: hasMedia ? pageMedia(page) : [],
		stats: parseStats(page.oembed('text')), createdAt: timeFromShortcode(lastSegment(link)),
	} : null;
};

const readPixiv: Reader = async (link, get) => {
	const hosts = ['www.phixiv.net'];
	const page = await getPage(get, link.fixed, hosts);
	const id = /\/statuses\/(\d+)$/.exec(page?.record ?? '')?.[1];
	const status = id && await getJson(get, 'https://www.phixiv.net/api/v1/statuses/' + id, hosts);
	if (!status?.account?.display_name || !attachmentsOf(status).length) return null;
	// Content: linked title, "by" and linked author, description, "#tag, #tag" line.
	const [, title, authorUrl, rest] = /^<strong><a[^>]*>(.*?)<\/a><\/strong><br \/>by <a href="([^"]+)">.*?<\/a>(.*)$/s.exec(status.content ?? '') ?? [];
	const lines = htmlToText(rest ?? '').split('\n');
	const tags = lines.at(-1)?.startsWith('#') ? lines.pop()! : '';
	return {
		author: status.account.display_name, authorUrl, avatar: status.account.avatar,
		title: title ? htmlToText(title) : undefined, text: lines.join('\n').trim(),
		media: attachmentsOf(status), sensitive: /#R-18/i.test(tags), createdAt: seconds(status.created_at),
	};
};

// The converter draws the whole post, text and reblogs included, as one picture.
const readTumblr: Reader = async (link, get) => {
	const page = await getPage(get, link.fixed, ['tpmblr.com']);
	const blog = new URL(link.fixed).pathname.split('/')[1];
	const media = page ? pageMedia(page) : [];
	const notes = /^([\d,]+) notes?$/.exec(page?.oembed('author_name') ?? '')?.[1];
	return media.length ? {
		author: blog, authorUrl: 'https://www.tumblr.com/' + blog,
		avatar: `https://api.tumblr.com/v2/blog/${blog}.tumblr.com/avatar/128`,
		media, stats: notes ? { likes: shortCount(notes) } : {},
	} : null;
};

const readFacebook: Reader = async (link, get) => {
	const page = await getPage(get, link.fixed, ['facebed.seria.moe']);
	const site = page?.first('og:site_name') ?? '';
	const url = page?.first('og:url');
	// Private and deleted posts give Facebook's login page, which has no address.
	if (!page || !url) return null;
	const [, date, time, zone] = /⌚ (\d{4}\/\d\d\/\d\d) (\d\d:\d\d:\d\d) UTC([+-]\d\d)/.exec(site) ?? [];
	return {
		url, author: page.first('og:title'), text: page.first('og:description'), media: pageMedia(page),
		stats: parseStats(site), createdAt: date ? seconds(`${date.replace(/\//g, '-')}T${time}${zone}:00`) : undefined,
	};
};

const readTwitch: Reader = async (link, get) => {
	const page = await getPage(get, link.fixed, ['fxtwitch.seria.moe']);
	const [, author, title] = /^(.+?) - (.+)$/s.exec(page?.first('og:title') ?? '') ?? [];
	const video = /"url":"https?:(\/\/fxtwitch\.seria\.moe\/m\/[^"\\]+)"/.exec(page?.html ?? '')?.[1];
	return page && author ? {
		author, title, media: video ? ['https:' + video] : pageMedia(page),
		avatar: /"accessory":\{"type":11,"media":\{"url":"(https:[^"\\]+)"/.exec(page.html)?.[1],
		stats: parseStats(page.first('og:site_name')),
		createdAt: Number(/(?:<|\\u003c)t:(\d+):/.exec(page.html)?.[1]) || undefined,
	} : null;
};

// YouTube gives only "2 months ago"; Discord then keeps that text up to date.
const UNIT_SECONDS: Record<string, number> = {
	second: 1, minute: 60, hour: 3600, day: 86400, week: 604800, month: 2629800, year: 31557600,
};
const findKey = (node: any, key: string): any => {
	if (!node || typeof node !== 'object') return undefined;
	if (!Array.isArray(node) && key in node) return node[key];
	for (const child of Object.values(node)) {
		const found = findKey(child, key);
		if (found !== undefined) return found;
	}
	return undefined;
};
const runs = (node: any): string => (node?.runs ?? []).map((run: any) => run.text).join('');
const largest = (image: any): string | undefined => image?.thumbnails?.at(-1)?.url?.replace(/^\/\//, 'https://');

const readYouTubePost: Reader = async (link, get) => {
	const response = await get(link.fixed + '?hl=en', ['www.youtube.com']);
	const data = response && /ytInitialData\s*=\s*(\{.*?\});<\/script>/s.exec(await response.text())?.[1];
	const post = data ? findKey(JSON.parse(data), 'backstagePostRenderer') : null;
	const attachment = post?.backstageAttachment;
	// Polls and quizzes cannot be shown in full.
	if (!post || attachment?.pollRenderer || attachment?.quizRenderer) return null;
	const images = attachment?.postMultiImageRenderer?.images ?? (attachment?.backstageImageRenderer ? [attachment] : []);
	const video = attachment?.videoRenderer;
	const [, amount, unit] = /^(\d+) (\w+?)s? ago/.exec(runs(post.publishedTimeText)) ?? [];
	const path = post.authorEndpoint?.browseEndpoint?.canonicalBaseUrl;
	return {
		url: link.fixed,
		author: runs(post.authorText), authorUrl: path ? 'https://www.youtube.com' + path : undefined,
		avatar: largest(post.authorThumbnail),
		text: [runs(post.contentText), video?.videoId ? 'https://youtu.be/' + video.videoId : ''].filter(Boolean).join('\n'),
		media: [...images.map((item: any) => largest(item.backstageImageRenderer?.image)), largest(video?.thumbnail)].filter(Boolean) as string[],
		stats: post.voteCount?.simpleText ? { likes: post.voteCount.simpleText } : {},
		createdAt: UNIT_SECONDS[unit] ? Math.floor(Date.now() / 1000) - Number(amount) * UNIT_SECONDS[unit] : undefined,
	};
};

const readers: Partial<Record<SupportedSite, Reader>> = {
	x: readX, bluesky: readBluesky, reddit: readReddit, tiktok: readTikTok, instagram: readInstagram, threads: readThreads,
	pixiv: readPixiv, tumblr: readTumblr, facebook: readFacebook, twitch: readTwitch,
};

export const fetchPost = async (link: MediaLink, fetcher: Fetch = fetch): Promise<Post | null> => {
	const reader = link.platform === 'youtube' && /\/post\//.test(link.fixed) ? readYouTubePost : readers[link.platform];
	if (!reader || new URL(link.fixed).hostname === 'fb.watch') return null;
	try {
		const data = await reader(link, getter(fetcher));
		if (!data || !(data.author || data.handle) || !(data.text || data.title || data.media.length)) return null;
		return {
			...data, platform: link.platform, media: [...new Set(data.media)], stats: data.stats ?? {},
			url: data.url ?? link.original.split(/[?#]/)[0],
		};
	}
	catch (error) {
		console.warn('Post data unavailable, sending the converted link instead (' + link.platform + '): ' + describeError(error));
		return null;
	}
};
