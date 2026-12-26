export type SupportedSite = 'x' | 'reddit' | 'tiktok' | 'instagram' | 'bluesky' |
	'threads' | 'pixiv' | 'tumblr' | 'youtube' | 'twitch' | 'facebook' | 'vimeo' | 'streamable' | 'dailymotion';

export interface MediaLink {
	platform: SupportedSite;
	original: string;
	fixed: string;
}
const URL_PATTERN = /https?:\/\/[^\s<>]+/gi;

// Query parameters a platform needs to open the right video; everything else is removed.
const KEEP_PARAMS: Partial<Record<SupportedSite, string[]>> = {
	youtube: ['v'], // set from the Shorts ID
	facebook: ['v'], // facebook.com/watch?v=<id>
	vimeo: ['h'], // private-link hash of unlisted videos
};

// "/blog/id" from tumblr.com/blog/id, tumblr.com/blog/view/blog/id and blog.tumblr.com/post/id.
const tumblrPost = (host: string, path: string): string | undefined => {
	const [, subdomain] = /^([\w-]+)\.tumblr\.com$/.exec(host) ?? [];
	const [, blog, id] = host === 'tumblr.com' || subdomain === 'www'
		? /^\/(?:blog\/view\/)?([\w-]+)\/(\d+)/.exec(path) ?? []
		: subdomain ? /^\/()(?:post|image)\/(\d+)/.exec(path) ?? [] : [];
	return id ? '/' + (blog || subdomain) + '/' + id : undefined;
};

// Community posts: youtube.com/post/<id> and youtube.com/channel/<channel>/community?lb=<id>.
const youtubePostId = (url: URL): string | undefined => {
	const id = /^\/post\/([^/]+)/.exec(url.pathname)?.[1] ??
		(/\/(?:community|posts)\/?$/.test(url.pathname) ? url.searchParams.get('lb') : undefined);
	return id && /^Ug[\w-]{10,60}$/.test(id) ? id : undefined;
};

// Older addresses of a Facebook post, as the "/<page>/posts/<id>" form the converter can open.
const facebookPost = (url: URL): string | undefined => {
	const [, group, groupPost] = /^\/groups\/([\w.-]+)\/permalink\/(\d+)/.exec(url.pathname) ?? [];
	if (group) return `/groups/${group}/posts/${groupPost}/`;
	if (!/^\/(?:story|permalink)\.php$/.test(url.pathname)) return undefined;
	const page = url.searchParams.get('id') ?? '', id = url.searchParams.get('story_fbid') ?? '';
	return /^\d+$/.test(page) && /^(?:\d+|pfbid\w+)$/.test(id) ? `/${page}/posts/${id}` : undefined;
};

// "/reel/<code>" also from "/<user>/reel/<code>/..."; undefined for profiles and audio pages.
const instagramPost = (path: string): string | undefined => {
	const [, kind, code, slash = ''] = /^\/(?:(?!(?:reels?|p|tv)\/)[\w.]+\/)?(reels?|p|tv)\/([\w-]+)(\/)?/i.exec(path) ?? [];
	return code && code !== 'audio' ? `/${kind.toLowerCase()}/${code}${slash}` : undefined;
};
// Without what can follow the post's code, such as "/media".
const threadsPost = (path: string): string | undefined => /^\/(?:@[^/]+\/post|t)\/[\w-]+/.exec(path)?.[0];

export const mediaLinkFromUrl = (raw: string): MediaLink | null => {
	let url: URL;
	try { url = new URL(raw); } catch { return null; }
	if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
	const host = url.hostname.toLowerCase();
	const path = url.pathname.toLowerCase();
	let platform: SupportedSite;
	let destination: string | undefined;
	// Only posts and videos are converted; profiles, home pages and feeds are left alone.
	if (['x.com','www.x.com','mobile.x.com','twitter.com','www.twitter.com','mobile.twitter.com'].includes(host) &&
		/^\/(?:i(?:\/web)?|[^/]+)\/status\/\d+/.test(path)) {
		platform = 'x'; destination = 'fxtwitter.com';
	} else if (['reddit.com','www.reddit.com','old.reddit.com','new.reddit.com','m.reddit.com'].includes(host) &&
		/^\/(?:(?:r|u|user)\/[^/]+\/)?(?:comments\/[^/]+|s\/[^/]+)/.test(path)) {
		platform = 'reddit'; destination = 'vxreddit.com';
	} else if ((['vm.tiktok.com','vt.tiktok.com'].includes(host) && /^\/[\w-]+\/?$/.test(path)) ||
		(['tiktok.com','www.tiktok.com','m.tiktok.com'].includes(host) && /^\/(?:@[^/]+\/(?:video|photo)\/\d+|t\/[\w-]+)/.test(path))) {
		platform = 'tiktok';
		destination = host.startsWith('vm.') ? 'vm.tnktok.com' :
			host.startsWith('vt.') ? 'vt.tnktok.com' : 'tnktok.com';
	} else if (['instagram.com','www.instagram.com','m.instagram.com'].includes(host) && instagramPost(url.pathname)) {
		platform = 'instagram'; destination = 'zzinstagram.com';
		url.pathname = instagramPost(url.pathname)!;
	} else if (host === 'bsky.app' && /^\/profile\/[^/]+\/post\//.test(path)) {
		platform = 'bluesky'; destination = 'bskye.app';
	} else if (['threads.net','www.threads.net','threads.com','www.threads.com'].includes(host) && threadsPost(url.pathname)) {
		platform = 'threads'; destination = 'fixthreads.seria.moe';
		url.pathname = threadsPost(url.pathname)!;
	} else if (['pixiv.net','www.pixiv.net'].includes(host) && /^\/(?:[a-z]{2}\/)?artworks\/\d+/.test(path)) {
		platform = 'pixiv'; destination = 'www.phixiv.net';
	} else if (tumblrPost(host, url.pathname)) {
		platform = 'tumblr'; destination = 'tpmblr.com';
		url.pathname = tumblrPost(host, url.pathname)!;
	} else if (['youtube.com','www.youtube.com','m.youtube.com'].includes(host) && youtubePostId(url)) {
		platform = 'youtube'; destination = 'www.youtube.com';
		url.pathname = '/post/' + youtubePostId(url);
	} else if (['youtube.com','www.youtube.com','m.youtube.com'].includes(host) && /^\/shorts\//.test(path)) {
		platform = 'youtube';
		const id = url.pathname.split('/')[2];
		if (!/^[\w-]{11}$/.test(id ?? '')) return null;
		url.hostname = 'www.youtube.com';
		url.pathname = '/watch';
		url.search = '?v=' + id;
		url.hash = '';
	} else if (host === 'clips.twitch.tv' && /^\/[\w-]+\/?$/.test(path)) {
		platform = 'twitch'; destination = 'fxtwitch.seria.moe';
		url.pathname = '/clip' + url.pathname;
	} else if (['twitch.tv','www.twitch.tv','m.twitch.tv'].includes(host) && /\/clip\/[\w-]+\/?$/.test(path)) {
		platform = 'twitch'; destination = 'fxtwitch.seria.moe';
	} else if (['facebook.com','www.facebook.com','m.facebook.com','web.facebook.com'].includes(host) &&
		(facebookPost(url) || /\/(reel|videos|watch|posts|share\/[rvp])\/./.test(path) || url.searchParams.has('v'))) {
		platform = 'facebook'; destination = 'facebed.seria.moe';
		url.pathname = facebookPost(url) ?? url.pathname;
	} else if (host === 'fb.watch') {
		platform = 'facebook'; // Short link: native preview, requires remote redirect to expand.
	} else if (['vimeo.com','www.vimeo.com','player.vimeo.com'].includes(host) && /(?:^|\/)\d+(?:\/|$)/.test(path)) {
		platform = 'vimeo';
	} else if (['streamable.com','www.streamable.com'].includes(host) && /^\/(?:[eo]\/)?\w+\/?$/.test(path)) {
		platform = 'streamable';
	} else if ((['dailymotion.com','www.dailymotion.com'].includes(host) && /^\/video\/\w+/.test(path)) ||
		(host === 'dai.ly' && /^\/\w+\/?$/.test(path))) {
		platform = 'dailymotion';
	} else return null;
	// Drop tracking and share parameters (?s=20, ?igsh=..., ?_t=...) and #fragments.
	// Only parameters that select the video itself are kept.
	const kept = new URLSearchParams();
	for (const key of KEEP_PARAMS[platform] ?? []) {
		const value = url.searchParams.get(key);
		if (value) kept.set(key, value);
	}
	url.search = kept.toString();
	url.hash = '';
	url.protocol = 'https:';
	if (destination) url.hostname = destination;
	url.port = '';
	return { platform, original: raw, fixed: url.toString() };
};

export const findMediaLinks = (content: string): MediaLink[] => {
	const links: MediaLink[] = [];
	const seen = new Set<string>();
	for (const match of (content || '').matchAll(URL_PATTERN)) {
		const candidate = match[0].replace(/[.,!?:;\]\)}'"]+$/g, '');
		const link = mediaLinkFromUrl(candidate);
		if (link && !seen.has(candidate)) { links.push(link); seen.add(candidate); }
		if (links.length >= 3) break;
	}
	return links;
};
// The source URL is used to derive a compact, meaningful post/clip identifier.
export const mediaLabel = (link: MediaLink): string => {
  const platform = link.platform === 'x' ? 'twitter' : link.platform;
  const url = new URL(link.original);
  const segments = url.pathname.split('/').filter(Boolean);
  const after = (...keys: string[]): string | undefined => {
    const index = segments.findIndex((part, i) => i + 1 < segments.length && keys.includes(part.toLowerCase()));
    return index < 0 ? undefined : segments[index + 1];
  };
  let id: string | undefined;
  switch (link.platform) {
    case 'x': id = after('status'); break;
    case 'reddit': id = after('comments') ?? after('s'); break;
    case 'tiktok': id = after('video') ?? (/^(vm|vt)\.tiktok\.com$/i.test(url.hostname) ? segments[0] : undefined); break;
    case 'instagram': id = after('reel','reels','p','tv'); break;
    case 'bluesky': id = after('post'); break;
    case 'threads': id = after('post','t'); break;
    case 'pixiv': id = after('artworks'); break;
    case 'tumblr': id = segments.find(part => /^\d+$/.test(part)); break;
    case 'youtube': id = after('shorts','post') ?? url.searchParams.get('lb') ?? undefined; break;
    case 'twitch': id = url.hostname === 'clips.twitch.tv' ? segments[0] : after('clip'); break;
    case 'facebook': id = after('reel','videos','posts','permalink','r','v','p') ?? url.searchParams.get('v') ?? url.searchParams.get('story_fbid') ?? undefined;
      if (!id && url.hostname === 'fb.watch') id = segments[0]; break;
    case 'vimeo': id = segments.find(part => /^\d+$/.test(part)); break;
    case 'streamable': id = segments[0]; break;
    case 'dailymotion': id = after('video') ?? (url.hostname === 'dai.ly' ? segments[0] : undefined); break;
  }
  // Never inject unsafe punctuation or Markdown into the visible label.
  if (!id || !/^[A-Za-z0-9_-]{2,64}$/.test(id)) return platform;
  return platform + '-' + id + (link.platform === 'tiktok' ? '.mp4' : '');
};

// Inline-code styling inside a masked link; the bot does not upload a media file.
export const proxyEmbedLine = (link: MediaLink): string => {
  const tick = String.fromCharCode(96);
  return '[' + tick + mediaLabel(link) + tick + '](' + link.fixed + ')';
};
