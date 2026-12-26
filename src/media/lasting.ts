import { Message, MessageEditOptions } from 'discord.js';
import { setTimeout as wait } from 'node:timers/promises';
import { describeError, isPermanentDiscordError } from '../shared/discord';
import { cardMessage, MAX_GALLERY_ITEMS } from './cards';
import { Post, PREVIEW_AGENT } from './posts';
import { request } from './request';

// Instagram's own media addresses expire after one to four days. The converter's do not:
// they lead to a fresh address each time. But the converter needs a while to learn a new
// post, so the card is sent at once and gets the lasting addresses later. Nothing hurries:
// the first try waits until most people have watched the video, as an edit may restart it.

const MINUTE = 60_000;
const DELAYS = [3 * MINUTE, 15 * MINUTE, 60 * MINUTE, 360 * MINUTE]; // each after the previous try
const TIMEOUT_MS = 15_000;

type Fetch = typeof request;

// Where the address leads now, or null while the converter does not know the post.
const targetOf = async (url: string, fetcher: Fetch): Promise<string | null> => {
	const response = await fetcher(url, {
		headers: { 'User-Agent': PREVIEW_AGENT }, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS),
	}).catch(() => null);
	await response?.body?.cancel().catch(() => undefined);
	return response && response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
};

// The post with lasting addresses, or the same post while they do not all work.
const withLastingMedia = async (post: Post, fetcher: Fetch): Promise<Post> => {
	const media = post.lastingMedia?.slice(0, MAX_GALLERY_ITEMS) ?? [];
	// One question first: it makes the converter read a post it does not know.
	const first = media.length ? await targetOf(media[0], fetcher) : null;
	if (!first) return post;
	const targets = [first, ...await Promise.all(media.slice(1).map(url => targetOf(url, fetcher)))];
	// For an item it does not have, the converter repeats the last one.
	if (targets.includes(null) || new Set(targets).size < media.length) return post;
	return { ...post, media, lastingMedia: undefined };
};

export const keepMedia = async (card: Pick<Message, 'edit'>, posts: Post[], hideSensitive: boolean,
	fetcher: Fetch = request, delays: readonly number[] = DELAYS): Promise<void> => {
	let shown = posts;
	for (const delay of delays) {
		if (!shown.some(post => post.lastingMedia?.length)) return;
		await wait(delay, undefined, { ref: false }); // does not keep the bot from stopping
		const next = await Promise.all(shown.map(post => withLastingMedia(post, fetcher)));
		if (next.every((post, i) => post === shown[i])) continue;
		try {
			await card.edit(cardMessage(next, hideSensitive) as MessageEditOptions);
			shown = next;
		}
		catch (error) {
			if (isPermanentDiscordError(error)) return; // the card was deleted
			console.warn('Card could not get lasting media addresses: ' + describeError(error));
		}
	}
};
