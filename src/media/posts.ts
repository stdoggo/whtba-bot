import { describeError } from '../shared/discord';
import { htmlToMarkdown, htmlToText, decodeHtml } from './html';
import { MediaLink, SupportedSite } from './sites';

// Reads the post behind a link, so it can be shown as a card (see cards.ts). X, Bluesky
// and YouTube give the data themselves; the other sites are read from the converter page
// the bot links to, the same page Discord would build its preview from. Any problem gives
// null and the caller falls back to the plain converted link.

export interface PostStats { replies?: string; reposts?: string; likes?: string; bookmarks?: string; views?: string; }

export interface QuotedPost {
	url?: string;
	author: string;
	handle?: string;
	authorUrl?: string;
	avatar?: string;
	text?: string;
	media: string[];
}

export interface Post {
	platform: SupportedSite;
	url: string; // the original post
	author?: string;
	handle?: string; // "@user", or "r/subreddit" on Reddit
	authorUrl?: string;
	avatar?: string;
	verified?: boolean;
	title?: string;
	text?: string; // plain text
	markdown?: string; // formatted text, already escaped (instead of text)
	tags?: string[];
	quote?: QuotedPost;
	media: string[]; // image and video URLs
	sensitive?: boolean; // adult content
	stats: PostStats;
	clippedBy?: string; // Twitch: who made the clip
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
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 });
const count = (value: unknown) => typeof value === 'number' ? compact.format(value) : undefined;
// "14497" and "276,850" become "14.5K" and "276.85K"; "35.5K" stays.
const shortCount = (value: string) => /^\d[\d,]*$/.test(value) ? compact.format(Number(value.replace(/,/g, ''))) : value;
const seconds = (date: unknown) => Math.floor(Date.parse(String(date)) / 1000) || undefined;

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
	return {
		url: tweet.url,
		author: tweet.author.name,
		handle: '@' + tweet.author.screen_name,
		authorUrl: tweet.author.url,
		avatar: tweet.author.avatar_url ?? undefined,
		verified: tweet.author.verification?.verified === true,
		text: tweet.text,
		quote: quote?.author ? {
			url: quote.url, author: quote.author.name, handle: '@' + quote.author.screen_name, authorUrl: quote.author.url,
			avatar: quote.author.avatar_url ?? undefined, text: quote.text, media: tweetMedia(quote),
		} : undefined,
		media: tweetMedia(tweet),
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

const blueskyMedia = async (embed: any, did: string, get: Get): Promise<string[]> => {
	const media = embed?.media ?? embed;
	const external = media?.external?.uri;
	if (media?.playlist && media.cid) return [await blueskyVideo(did, media.cid, get)];
	if (external && /\.gif(?:\?|$)/i.test(external)) return [external];
	return (media?.images ?? []).map((image: any) => image.fullsize);
};

const ADULT_LABELS = ['porn', 'sexual', 'nudity', 'graphic-media'];

const readBluesky: Reader = async (link, get) => {
	const [, actor, id] = /^\/profile\/([^/]+)\/post\/([^/]+)/.exec(decodeURIComponent(new URL(link.original).pathname)) ?? [];
	const uri = encodeURIComponent(`at://${actor}/app.bsky.feed.post/${id}`);
	const post = (await getJson(get, 'https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?depth=0&parentHeight=0&uri=' + uri,
		['public.api.bsky.app']))?.thread?.post;
	if (!post?.author) return null;
	const { author, record, embed } = post;
	const quoted = embed?.record?.record ?? embed?.record;
	const external: string | undefined = (embed?.media ?? embed)?.external?.uri;
	const [media, quotedMedia] = await Promise.all([
		blueskyMedia(embed, author.did, get),
		quoted?.author ? blueskyMedia(quoted.embeds?.[0], quoted.author.did, get) : [],
	]);
	return {
		author: author.displayName || author.handle,
		handle: '@' + author.handle,
		authorUrl: 'https://bsky.app/profile/' + author.handle,
		avatar: author.avatar,
		// Bluesky shortens links in the text; the link card has the full address.
		text: [record?.text, external && !media.length && !record?.text?.includes(external) ? external : ''].filter(Boolean).join('\n'),
		quote: quoted?.author && quoted.value ? {
			url: `https://bsky.app/profile/${quoted.author.handle}/post/${String(quoted.uri).split('/').at(-1)}`,
			author: quoted.author.displayName || quoted.author.handle, handle: '@' + quoted.author.handle,
			authorUrl: 'https://bsky.app/profile/' + quoted.author.handle, avatar: quoted.author.avatar,
			text: quoted.value.text, media: quotedMedia,
		} : undefined,
		media,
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
	const handle = account?.username ? '@' + account.username : name.handle;
	return media.length ? {
		author: account?.display_name || name.author, handle,
		authorUrl: handle && 'https://www.tiktok.com/' + handle, avatar: account?.avatar,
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
	const artwork = /artworks\/(\d+)/.exec(link.fixed)?.[1];
	const details = (await getJson(get, 'https://www.pixiv.net/ajax/illust/' + artwork, ['www.pixiv.net']))?.body;
	// Content: linked title, "by" and linked author, description, "#tag, #tag" line.
	const [, title, authorUrl, rest] = /^<strong><a[^>]*>(.*?)<\/a><\/strong><br \/>by <a href="([^"]+)">.*?<\/a>(.*)$/s.exec(status.content ?? '') ?? [];
	const lines = htmlToText(rest ?? '').split('\n');
	const tags = lines.at(-1)?.startsWith('#') ? lines.pop()! : '';
	return {
		author: status.account.display_name, authorUrl, avatar: status.account.avatar,
		title: title ? htmlToText(title) : undefined, text: lines.join('\n').trim(),
		media: attachmentsOf(status), sensitive: details?.xRestrict > 0 || /#R-18/i.test(tags),
		stats: details ? {
			likes: count(details.likeCount), bookmarks: count(details.bookmarkCount),
			replies: count(details.commentCount), views: count(details.viewCount),
		} : {}, createdAt: seconds(status.created_at),
	};
};

// Every public blog publishes its posts as JSON ("var tumblr_api_read = {...};").
const readTumblr: Reader = async (link, get) => {
	const [, blog, id] = new URL(link.fixed).pathname.split('/');
	const host = blog.toLowerCase() + '.tumblr.com';
	const response = await get(`https://${host}/api/read/json?id=${id}&debug=1`, [host]).catch(() => null);
	const data = response && /^var tumblr_api_read = (\{.*\});?\s*$/s.exec(await response.text())?.[1];
	const post = data ? JSON.parse(data).posts?.[0] : null;
	const html = post && { regular: post['regular-body'], photo: post['photo-caption'], video: post['video-caption'] }[post.type as string];
	if (html === null || html === undefined) return drawnTumblrPost(link, get, blog);
	const photos = post.photos?.length ? post.photos.map((photo: any) => photo['photo-url-1280']) : [post['photo-url-1280']];
	const body = htmlToMarkdown(html);
	return {
		author: post.tumblelog?.title || blog, authorUrl: `https://${host}/`,
		avatar: post.tumblelog?.avatar_url_512 ?? tumblrAvatar(blog),
		markdown: [post['regular-title'] ? htmlToMarkdown('<h1>' + post['regular-title'] + '</h1>').text : '', body.text].filter(Boolean).join('\n\n'),
		tags: post.tags, media: [...photos, ...htmlToMarkdown(post['video-player'] || '').media, ...body.media].filter(Boolean),
		createdAt: post['unix-timestamp'],
	};
};

const tumblrAvatar = (blog: string) => `https://api.tumblr.com/v2/blog/${blog}.tumblr.com/avatar/128`;

// Questions, audio and blogs without public JSON: the converter draws the whole post,
// text and reblogs included, as one picture.
const drawnTumblrPost = async (link: MediaLink, get: Get, blog: string): Promise<PostData | null> => {
	const page = await getPage(get, link.fixed, ['tpmblr.com']);
	const media = page ? pageMedia(page) : [];
	return media.length ? { author: blog, authorUrl: 'https://www.tumblr.com/' + blog, avatar: tumblrAvatar(blog), media } : null;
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

const findKey = (node: any, key: string): any => {
	if (!node || typeof node !== 'object') return undefined;
	if (!Array.isArray(node) && key in node) return node[key];
	for (const child of Object.values(node)) {
		const found = findKey(child, key);
		if (found !== undefined) return found;
	}
	return undefined;
};
const texts = (node: any): string[] => !node || typeof node !== 'object' ? []
	: [...typeof node.content === 'string' ? [node.content] : [], ...Object.values(node).flatMap(texts)];

const readTwitch: Reader = async (link, get) => {
	const page = await getPage(get, link.fixed, ['fxtwitch.seria.moe']);
	const [, author, title] = /^(.+?) - (.+)$/s.exec(page?.first('og:title') ?? '') ?? [];
	if (!page || !author) return null;
	// The converter's own card names the clip's maker and has a direct video address.
	const own = /<script id="discord:component-embed"[^>]*>(.*?)<\/script>/s.exec(page.html)?.[1];
	const component = own ? JSON.parse(own).component : null;
	const video: string | undefined = findKey(component, 'items')?.[0]?.media?.url;
	const maker = /Clipped by \[((?:\\.|[^\]\\])+)\]/.exec(texts(component).join('\n'))?.[1];
	return {
		author, title, media: video?.startsWith('http') ? [video.replace(/^http:/, 'https:')] : pageMedia(page),
		avatar: findKey(component, 'accessory')?.media?.url,
		stats: parseStats(page.first('og:site_name')), clippedBy: maker?.replace(/\\(.)/g, '$1'),
	};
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
	const path = post.authorEndpoint?.browseEndpoint?.canonicalBaseUrl;
	return {
		url: link.fixed,
		author: runs(post.authorText), authorUrl: path ? 'https://www.youtube.com' + path : undefined,
		avatar: largest(post.authorThumbnail),
		text: [runs(post.contentText), video?.videoId ? 'https://youtu.be/' + video.videoId : ''].filter(Boolean).join('\n'),
		media: [...images.map((item: any) => largest(item.backstageImageRenderer?.image)), largest(video?.thumbnail)].filter(Boolean) as string[],
		stats: post.voteCount?.simpleText ? { likes: post.voteCount.simpleText } : {},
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
		if (!data || !(data.author || data.handle) || !(data.text || data.markdown || data.title || data.media.length)) return null;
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
