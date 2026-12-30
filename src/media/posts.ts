import { describeError, sleep } from '../shared/discord';
import { htmlToMarkdown, htmlToText, decodeHtml, linkLabel, literal } from './html';
import { request } from './request';
import { MediaLink, SupportedSite } from './sites';

// Reads the post behind a link, so it can be shown as a card (see cards.ts). Bluesky,
// Instagram, Threads, Tumblr and YouTube are asked first themselves; the other sites, and
// whatever is missing, are read from converter services. Any problem gives null and the
// caller falls back to the plain converted link.

export interface PostStats { replies?: string; reposts?: string; likes?: string; bookmarks?: string; views?: string; }

export interface QuotedPost {
	url?: string;
	author?: string;
	handle?: string;
	authorUrl?: string;
	avatar?: string;
	text?: string;
	media: string[];
}

export interface CommunityNote { text: string; markdown: string; }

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
	translatedFrom?: string; // the texts are translations from this language
	communityNote?: CommunityNote; // X: readers' correction of the post
	stats: PostStats;
	clippedBy?: string; // Twitch: who made the clip
	createdAt?: number; // Unix seconds
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 6000;
const FACEBOOK_TIMEOUT_MS = 10_000; // its converter often needs four to six seconds
// Extra wait for the better source once another one has a complete post.
const OWN_PAGE_WAIT_MS = 3500; // Instagram's and Threads' own pages tell more
const X_WAIT_MS = 2000; // the first X source also tells the views, the second one translates
const GIF_WAIT_MS = 2000;
const CONVERTER_WAIT_MS = 300; // only gives more lasting addresses, and never for new posts
const MAX_REDIRECTS = 3;
// Converters only serve post data to link-preview crawlers.
const PREVIEW_AGENT = 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)';

// Pages can redirect or refer to other addresses; only the hosts named by the caller are
// ever requested. Returns null for anything but a successful response.
// What went wrong is added to `problems`. A source that fails for a moment is asked again.
type Get = (url: string, hosts: string[]) => Promise<Response | null>;
const RETRY_DELAYS = [500, 1500];
const isTemporary = (status: number) => status >= 500 || status === 429;
const getter = (fetcher: Fetch, timeout: number, problems: string[]): Get => {
	const signal = AbortSignal.timeout(timeout);
	const ask = async (url: URL, init: RequestInit): Promise<Response> => {
		for (let attempt = 0; ; attempt++) {
			const last = attempt === RETRY_DELAYS.length || signal.aborted;
			try {
				const response = await fetcher(url.toString(), init);
				if (last || !isTemporary(response.status)) return response;
				await response.body?.cancel();
			}
			catch (error) {
				if (last || signal.aborted) {
					const { cause } = error as { cause?: unknown }; // "fetch failed" alone does not say why
					problems.push(url.hostname + ' ' + describeError(error) + (cause ? ' (' + describeError(cause) + ')' : ''));
					throw error;
				}
			}
			await sleep(RETRY_DELAYS[attempt]);
		}
	};
	return async (start, hosts) => {
		let url = new URL(start);
		for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
			if (url.protocol !== 'https:' || !hosts.includes(url.hostname)) return null;
			const response = await ask(url, {
				// The cookie answers YouTube's consent page, shown in some countries.
				headers: { 'User-Agent': PREVIEW_AGENT, ...url.hostname === 'www.youtube.com' ? { Cookie: 'SOCS=CAI' } : {} },
				redirect: 'manual', signal,
			});
			const location = response.headers.get('location');
			if (response.status < 300 || response.status >= 400 || !location) {
				if (!response.ok) problems.push(url.hostname + ' ' + response.status);
				return response.ok ? response : null;
			}
			url = new URL(location, url);
		}
		return null;
	};
};

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 });
const count = (value: unknown) => typeof value === 'number' && value >= 0 ? compact.format(value) : undefined; // hidden counts are -1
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
// Looks for the post in every finished <script> with the marker while the page arrives,
// and does not wait for the rest of the page once it is found.
const readScripts = async <T>(response: Response, marker: string, parse: (html: string) => T | null): Promise<T | null> => {
	if (!response.body) return parse(await response.text());
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let html = ''; // what is not searched yet
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return parse(html);
		html += decoder.decode(value, { stream: true });
		const start = html.indexOf(marker);
		const end = html.indexOf('</script>', start);
		if (start < 0 || end < 0) continue;
		const found = parse(html.slice(0, end + '</script>'.length));
		if (found) {
			reader.cancel().catch(() => undefined);
			return found;
		}
		html = html.slice(end + '</script>'.length);
	}
};
// The object that passes the test, from the JSON the page keeps in its scripts.
const findInScripts = (html: string, marker: string, matches: (object: any) => boolean): any => {
	for (const [, json] of html.matchAll(/<script type="application\/json"[^>]*>(.*?)<\/script>/gs)) {
		const found = json.includes(marker) ? find(JSON.parse(json), matches) : undefined;
		if (found) return found;
	}
	return null;
};
const lastSegment = (link: MediaLink) => new URL(link.fixed).pathname.split('/').filter(Boolean).at(-1);

// The results of sources asked at the same time; null for those that failed or are late.
// extraWait tells from the results so far how long the rest is still worth waiting for;
// undefined means until they answer or the time limit ends.
const gather = <T extends unknown[]>(sources: { [K in keyof T]: Promise<T[K]> },
	extraWait: (results: { [K in keyof T]: T[K] | null }) => number | undefined): Promise<{ [K in keyof T]: T[K] | null }> => new Promise(resolve => {
		const results = sources.map(() => null) as { [K in keyof T]: T[K] | null };
		let open = sources.length;
		let timer: NodeJS.Timeout | undefined;
		const finish = () => {
			clearTimeout(timer);
			resolve([...results] as typeof results);
		};
		sources.forEach((source, i) => source.catch(() => null).then(result => {
			results[i] = result as T[number];
			const wait = --open ? extraWait(results) : 0;
			if (wait === 0) finish();
			else if (wait !== undefined) timer ??= setTimeout(finish, wait);
		}));
	});

// The first object in the data that passes the test.
const find = (node: any, matches: (object: any) => boolean): any => {
	if (!node || typeof node !== 'object') return undefined;
	if (!Array.isArray(node) && matches(node)) return node;
	for (const child of Object.values(node)) {
		const found = find(child, matches);
		if (found) return found;
	}
	return undefined;
};
const findKey = (node: any, key: string): any => find(node, object => key in object)?.[key];

// ---------------------------------------------------------------------------
// Sites
// ---------------------------------------------------------------------------
type PostData = Omit<Post, 'platform' | 'url' | 'stats'> & { url?: string; stats?: PostStats };
type Reader = (link: MediaLink, get: Get) => Promise<PostData | null>;

const tweetMedia = (tweet: any): string[] => (tweet?.media?.all ?? []).map((item: any) => item?.url).filter(Boolean);

// A quoted tweet's poll or article, which the converted link does not show either.
const quotedTweet = (tweet: any): QuotedPost => {
	const { poll, article, author } = tweet;
	const pollText = poll ? [
		...(poll.choices ?? []).map((choice: any) => `• ${choice.label}: ${choice.percentage}%`),
		...poll.total_votes !== undefined ? [count(poll.total_votes) + ' votes'] : [],
	].join('\n') : '';
	// The tweet of an article is often nothing but the article's address or title.
	const ownText = article && (/^https?:\/\/\S+$/.test(tweet.text ?? '') || tweet.text === article.title) ? '' : tweet.text;
	const cover = article?.cover_media?.media_info?.original_img_url;
	return {
		url: tweet.url, author: author.name, handle: '@' + author.screen_name, authorUrl: author.url, avatar: author.avatar_url ?? undefined,
		text: [ownText, pollText, article?.title, article?.preview_text].filter(Boolean).join('\n\n'),
		media: [...tweetMedia(tweet), ...cover ? [cover] : []],
	};
};

// The second source's post in the form of the first one. It does not tell the views or
// whether the account is verified.
const convertedTweet = (post: any): any => {
	if (!post?.user_screen_name || !post.user_name) return null;
	const profile = 'https://x.com/' + post.user_screen_name;
	const options: { name: string; votes: number; percent: number }[] = post.pollData?.options ?? []; // empty for link previews
	return {
		url: profile + '/status/' + post.tweetID, text: post.text, created_timestamp: post.date_epoch,
		author: {
			name: post.user_name, screen_name: post.user_screen_name, url: profile,
			avatar_url: post.user_profile_image_url?.replace(/_normal(?=\.\w+$)/, '_200x200'),
		},
		replies: post.replies, retweets: post.retweets, likes: post.likes, possibly_sensitive: post.possibly_sensitive,
		media: { all: (post.media_extended ?? []).filter((item: any) => item?.id_str) }, // the others are link previews
		poll: options.length ? {
			choices: options.map(({ name, percent }) => ({ label: name, percentage: percent })),
			total_votes: options.reduce((sum, option) => sum + option.votes, 0),
		} : undefined,
		lang: post.lang, translation: post.translation,
		community_note: post.communityNote ? { text: post.communityNote } : undefined,
		article: post.article ? { ...post.article, cover_media: { media_info: { original_img_url: post.article.image } } } : undefined,
		quote: convertedTweet(post.qrt),
	};
};

// Polls and articles are only shown in full by the converted link.
const hasCard = (tweet: any): boolean => Boolean(tweet?.author && !tweet.poll && !tweet.article);

// Turkish is left as it is, the server reads it. "qme", "zxx" and "und" stand for posts
// without words, such as only a picture or a link.
const TARGET_LANGUAGE = 'en';
const NOT_TRANSLATED = new RegExp('^(' + TARGET_LANGUAGE + '|tr|q..|zxx|und|art)$');
const needsTranslation = (tweet: any): boolean =>
	Boolean(tweet?.text && tweet.lang) && !NOT_TRANSLATED.test(tweet.lang);
const languageNames = new Intl.DisplayNames(['en'], { type: 'language' });

// The post with the second source's translation, if it has one.
const translate = (tweet: any, translation: any): { tweet: any; from?: string } => {
	if (!needsTranslation(tweet) || !translation?.text?.trim() || translation.text.trim() === tweet.text.trim()) return { tweet };
	let from = String(translation.source_language ?? tweet.lang);
	try { from = languageNames.of(from) ?? from; }
	catch { /* not a language code */ }
	// Translations have X's short addresses, the post's own text has the real ones.
	const links = (tweet.raw_text?.facets ?? []).filter((facet: any) => facet?.type === 'url' && facet.original && facet.replacement);
	const text = links.reduce((result: string, { original, replacement }: any) => result.split(original).join(replacement), translation.text.trim());
	return { tweet: { ...tweet, text }, from };
};

// The note's addresses are shortened; its entities tell where they lead.
const communityNote = (note: any): CommunityNote | undefined => {
	if (!note?.text) return undefined;
	const text = String(note.text);
	let markdown = '', end = 0;
	for (const { fromIndex, toIndex, ref } of [...note.entities ?? []].sort((a, b) => a.fromIndex - b.fromIndex)) {
		const label = text.slice(fromIndex, toIndex);
		if (fromIndex < end || !/^\S+\.\S+$/.test(label) || !/^https:\/\/[^\s()]+$/.test(ref?.url ?? '')) continue;
		markdown += literal(text.slice(end, fromIndex)) + '[' + linkLabel(literal(label)) + '](' + ref.url + ')';
		end = toIndex;
	}
	return { text, markdown: markdown + literal(text.slice(end)) };
};

// X keeps GIFs as silent videos, which Discord does not play by itself. A converter has
// them as real GIFs; the video stays if it does not answer in time.
const withGifs = async (tweet: any, get: Get): Promise<any> => {
	if (!tweet?.media?.all?.some((item: any) => item?.type === 'gif')) return tweet;
	const all = await Promise.all(tweet.media.all.map(async (item: any) => {
		const name = item?.type === 'gif' && /^https:\/\/video\.twimg\.com\/(tweet_video\/[\w-]+)\.mp4/.exec(item.url)?.[1];
		if (!name) return item;
		const url = 'https://gif.fxtwitter.com/' + name + '.gif';
		const response = await Promise.race([get(url, ['gif.fxtwitter.com']).catch(() => null), sleep(GIF_WAIT_MS)]);
		response?.body?.cancel().catch(() => undefined);
		return response?.headers.get('content-type') === 'image/gif' ? { ...item, url } : item;
	}));
	return { ...tweet, media: { ...tweet.media, all } };
};

// Now and then a source does not answer at all, so two independent ones are asked.
const readX: Reader = async (link, get) => {
	const id = /\/status\/(\d+)/.exec(new URL(link.original).pathname)?.[1];
	const [first, second] = await gather<[any, any]>([
		getJson(get, 'https://api.fxtwitter.com/status/' + id, ['api.fxtwitter.com']).then(answer => answer?.tweet),
		getJson(get, 'https://api.vxtwitter.com/i/status/' + id + '/' + TARGET_LANGUAGE, ['api.vxtwitter.com']).then(convertedTweet),
	], ([full, other]) => !full ? other ? X_WAIT_MS : undefined
		: hasCard(full) && (needsTranslation(full) || needsTranslation(full.quote)) ? X_WAIT_MS : 0);
	const { tweet, from } = translate(first ?? second, second?.translation);
	const quote = translate(tweet?.quote, second?.quote?.translation);
	if (!hasCard(tweet)) return null;
	const [withMedia, quoted] = await Promise.all([withGifs(tweet, get), withGifs(quote.tweet, get)]);
	return {
		url: tweet.url,
		author: tweet.author.name,
		handle: '@' + tweet.author.screen_name,
		authorUrl: tweet.author.url,
		avatar: tweet.author.avatar_url ?? undefined,
		verified: tweet.author.verification?.verified === true,
		text: tweet.text,
		quote: tweet.quote?.author ? quotedTweet(quoted) : undefined,
		translatedFrom: from ?? quote.from,
		communityNote: communityNote(tweet.community_note),
		media: tweetMedia(withMedia),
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

const profileUrl = (site: 'instagram' | 'threads', handle: string) =>
	site === 'threads' ? 'https://www.threads.com/' + handle : 'https://www.instagram.com/' + handle.slice(1) + '/';

// A single photo is written into the page itself, without the JSON. Some posts are said to
// have 0 likes and no comments: that means the numbers are not told.
const embeddedInstagramPhoto = (html: string): PostData | null => {
	const username = /class="UsernameText">([\w.]+)</.exec(html)?.[1];
	const image = /<img class="EmbeddedMediaImage"[^>]*?\ssrcset="(\S+)/.exec(html)?.[1]; // the largest is first
	if (!username || !image) return null;
	const number = (pattern: RegExp) => count(Number(pattern.exec(html)?.[1].replace(/\D/g, '')) || undefined);
	const caption = /<div class="Caption">\s*<a class="CaptionUsername".*?<\/a>(.*?)(?:<div class="CaptionComments"|<\/div>)/s.exec(html)?.[1];
	return {
		handle: '@' + username, avatar: decodeHtml(/<a class="Avatar[^>]*>\s*<img src="([^"]+)"/.exec(html)?.[1] ?? '') || undefined,
		verified: html.includes('VerifiedSprite'), text: caption && htmlToText(caption), media: [decodeHtml(image)],
		stats: { likes: number(/>([\d,.]+) likes?</), replies: number(/>View (?:all )?([\d,.]+) comments?</) },
	};
};

// The page Instagram offers for embedding a post on other websites has the post as JSON
// inside a JSON string. Posts that need a login, for example by age, are left out.
type InstagramPost = PostData & { hasUntoldVideo?: boolean }; // a video of which only the cover is told
const embeddedInstagramPost = (html: string): InstagramPost | null => {
	if (/\bGraphImage\b/.test(html)) return embeddedInstagramPhoto(html);
	const context = /"contextJSON":("(?:[^"\\]|\\.)*")/.exec(html)?.[1];
	const post = context && JSON.parse(JSON.parse(context))?.gql_data?.shortcode_media;
	if (!post?.owner?.username) return null;
	const items = post.edge_sidecar_to_children?.edges?.map((edge: any) => edge.node) ?? [post];
	return {
		handle: '@' + post.owner.username, avatar: post.owner.profile_pic_url, verified: post.owner.is_verified === true,
		text: post.edge_media_to_caption?.edges?.[0]?.node?.text,
		media: items.map((item: any) => item.video_url ?? item.display_url).filter(Boolean),
		hasUntoldVideo: items.some((item: any) => item.is_video && !item.video_url),
		stats: { likes: count(post.edge_liked_by?.count || undefined), replies: count(post.edge_media_to_comment?.count || undefined) },
	};
};

// The post's normal page tells the videos missing from the embed page. It is only asked for
// those: it soon wants a login from an address that asks often.
const instagramVideos = async (code: string, get: Get): Promise<string[] | null> => {
	for (const kind of ['p', 'reel']) {
		const response = await get(`https://www.instagram.com/${kind}/${code}/`, ['www.instagram.com']).catch(() => null);
		const post = response && await readScripts(response, '"video_versions"', html =>
			findInScripts(html, '"video_versions"', object => object.code === code && (object.carousel_media || object.video_versions))).catch(() => null);
		if (post) return (post.carousel_media ?? [post]).map(threadsItem).filter(Boolean);
	}
	return null;
};

// Instagram's own page can refuse an address that asks often. The converter's two services
// fill the gaps: one knows the author and the text of most posts, the other every item of
// an album. The second one's record has placeholders for the author, counts and date
// ("NOT_SET", 0, now): not used.
const readInstagram: Reader = async (link, get) => {
	const { pathname } = new URL(link.fixed);
	const readOwn = async (): Promise<InstagramPost | null> => {
		const code = pathname.split('/')[2];
		const response = await get(`https://www.instagram.com/p/${code}/embed/captioned/`, ['www.instagram.com']);
		const post = response && embeddedInstagramPost(await response.text());
		return post?.hasUntoldVideo ? { ...post, media: await instagramVideos(code, get) ?? post.media } : post;
	};
	const readAlbum = async () => {
		const page = await getPage(get, 'https://fxig.seria.moe' + pathname, ['fxig.seria.moe']).catch(() => null);
		const items = attachmentsOf(await getJson(get, page?.record, ['fxig.seria.moe']));
		// An album has a record. Without it, its page would silently show only one picture.
		return items.length ? items : page && (!page.record || page.first('og:video')) ? pageMedia(page) : [];
	};
	const [own, details, album] = await gather<[InstagramPost | null, Page | null, string[]]>([
		readOwn(),
		getPage(get, 'https://eeinstagram.com' + pathname, ['eeinstagram.com']),
		readAlbum(),
	], ([ownPost, author, media]) => ownPost?.media.length ? media ? 0 : CONVERTER_WAIT_MS
		: author?.first('twitter:title')?.startsWith('@') && media?.length ? OWN_PAGE_WAIT_MS : undefined);
	const named = /^@[\w.]+$/.test(details?.first('twitter:title') ?? '') ? details! : undefined;
	const handle = own?.handle ?? named?.first('twitter:title');
	const video = named?.first('og:video');
	const isReel = /^\/(?:reels?|tv)\//.test(pathname);
	// The converter's addresses are preferred because Instagram's own expire. But for videos
	// Instagram does not tell, they lead nowhere.
	const media = !own?.hasUntoldVideo && album?.length && album.length >= (own?.media.length ?? 0) ? album : own?.media.length ? own.media
		: isReel && video ? [new URL(video, 'https://eeinstagram.com').toString()] : [];
	return media.length ? {
		verified: own?.verified, avatar: own?.avatar, stats: own?.stats, ...handle ? { handle, authorUrl: profileUrl('instagram', handle) } : { author: 'Instagram' },
		text: own?.text || named?.first('og:description'), media, createdAt: timeFromShortcode(lastSegment(link)),
	} : null;
};

const threadsItem = (item: any): string | undefined => item.video_versions?.[0]?.url ?? item.image_versions2?.candidates?.[0]?.url;

// What a post and a quoted post have in common.
const threadsContent = (post: any) => {
	const handle = '@' + post.user.username;
	const preview = post.text_post_app_info?.link_preview_attachment?.url;
	const address = preview && (/^https:\/\/l\.threads\.(?:com|net)\//.test(preview) ? new URL(preview).searchParams.get('u') : preview);
	const text: string = post.caption?.text ?? '';
	const items = post.carousel_media?.length ? post.carousel_media : [post, post.text_post_app_info?.linked_inline_media ?? {}]; // or a shared Instagram post
	const media: string[] = items.map(threadsItem).filter(Boolean);
	const previewImage = post.text_post_app_info?.link_preview_attachment?.image_url;
	return {
		handle, authorUrl: profileUrl('threads', handle), avatar: post.user.profile_pic_url as string | undefined,
		text: [text, address && !text.includes(address) ? address : ''].filter(Boolean).join('\n'),
		media: media.length || !previewImage ? media : [previewImage as string],
	};
};

const threadsPagePost = (html: string, code: string): PostData | null => {
	const post = findInScripts(html, '"text_post_app_info"', object => object.code === code && object.user?.username && object.text_post_app_info);
	if (!post) return null;
	const quoted = post.text_post_app_info.share_info?.quoted_post;
	return {
		...threadsContent(post), verified: post.user.is_verified === true,
		quote: quoted?.user?.username ? { url: `https://www.threads.com/@${quoted.user.username}/post/${quoted.code}`, ...threadsContent(quoted) } : undefined,
		stats: { replies: count(post.text_post_app_info.direct_reply_count), likes: count(post.like_count) },
	};
};

const convertedThreadsPost = (page: Page | null): PostData | null => {
	const handle = /^(@[\w.]+)/.exec(page?.first('og:title') ?? '')?.[1];
	if (!page || !handle) return null;
	// The page's picture is the profile picture when the post has no media.
	const hasMedia = page.first('twitter:card') !== 'summary';
	const [text, quoted] = (page.first('og:description') ?? '').split(/\s*↪ Quoting (?=@[\w.]+\n)/);
	const [, quotedHandle, quotedText] = /^(@[\w.]+)\n(.*)$/s.exec(quoted ?? '') ?? [];
	return {
		handle, authorUrl: profileUrl('threads', handle), avatar: hasMedia ? undefined : page.first('og:image'),
		text, media: hasMedia ? pageMedia(page) : [], stats: parseStats(page.oembed('text')),
		quote: quotedHandle ? { handle: quotedHandle, authorUrl: profileUrl('threads', quotedHandle), text: quotedText, media: [] } : undefined,
	};
};

const readThreads: Reader = async (link, get) => {
	const code = lastSegment(link) ?? '';
	const [own, converted] = await gather<[PostData | null, PostData | null]>([
		get('https://www.threads.com' + new URL(link.fixed).pathname, ['www.threads.com'])
			.then(response => response && readScripts(response, '"text_post_app_info"', html => threadsPagePost(html, code))),
		getPage(get, link.fixed, ['fixthreads.seria.moe']).then(convertedThreadsPost),
	], ([ownPost, convertedPost]) => ownPost ? 0 : convertedPost ? OWN_PAGE_WAIT_MS : undefined);
	const post = own ?? converted;
	return post && { ...post, createdAt: timeFromShortcode(code) };
};

const readPixiv: Reader = async (link, get) => {
	const hosts = ['www.phixiv.net'];
	const artwork = /artworks\/(\d+)/.exec(link.fixed)?.[1];
	const detailsRequest = getJson(get, 'https://www.pixiv.net/ajax/illust/' + artwork, ['www.pixiv.net']); // at the same time
	const page = await getPage(get, link.fixed, hosts);
	const id = /\/statuses\/(\d+)$/.exec(page?.record ?? '')?.[1];
	const status = id && await getJson(get, 'https://www.phixiv.net/api/v1/statuses/' + id, hosts);
	if (!status?.account?.display_name || !attachmentsOf(status).length) return null;
	const details = (await detailsRequest)?.body;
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

// "😂 👍 415 • 💬 15 • 🔁 9": the total comes after the post's most used reactions.
const facebookLikes = (site: string): PostStats => {
	const total = /(\d[\d.,]*[KMB]?)\s*•\s*$/.exec(/^(.*?)💬/mu.exec(site)?.[1] ?? '')?.[1];
	return total ? { likes: shortCount(total) } : {};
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
		stats: { ...parseStats(site), ...facebookLikes(site) }, createdAt: date ? seconds(`${date.replace(/\//g, '-')}T${time}${zone}:00`) : undefined,
	};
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

export const fetchPost = async (link: MediaLink, fetcher: Fetch = request): Promise<Post | null> => {
	const reader = link.platform === 'youtube' && /\/post\//.test(link.fixed) ? readYouTubePost : readers[link.platform];
	if (!reader || new URL(link.fixed).hostname === 'fb.watch') return null;
	const problems: string[] = [];
	const giveUp = (reason: string) => {
		console.warn('No post card, sending the converted link instead (' + link.platform + '): ' + reason);
		return null;
	};
	try {
		const data = await reader(link, getter(fetcher, link.platform === 'facebook' ? FACEBOOK_TIMEOUT_MS : TIMEOUT_MS, problems));
		if (!data || !(data.author || data.handle) || !(data.text || data.markdown || data.title || data.media.length)) {
			return giveUp(problems.join(', ') || 'the source has no complete post');
		}
		return {
			...data, platform: link.platform, media: [...new Set(data.media)], stats: data.stats ?? {},
			url: data.url ?? link.original.split(/[?#]/)[0],
		};
	}
	catch (error) {
		return giveUp(problems.join(', ') || describeError(error));
	}
};
