import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'discord.js';
import { describeError } from '../shared/discord';

// Small icons on post cards. They are emojis of the bot's own application, uploaded
// from assets/card-icons the first time the bot starts; they do not use the server's
// emoji slots. Until they are available, cards show standard emojis instead.

const DIRECTORY = path.join(__dirname, '../../assets/card-icons');
const FALLBACK = {
	reply: '💬', repost: '🔁', like: '❤️', view: '📊', upvote: '⬆️', comment: '💬', heart: '❤️', bubble: '💬', thumb: '👍',
	tiktok_comment: '💬', tiktok_share: '↪️', threads_comment: '💬', threads_like: '❤️',
	pixiv_like: '😊', pixiv_bookmark: '❤️', pixiv_comment: '💬', pixiv_view: '👁️', verified: '☑️', reblog: '🔁',
	x: 'X', threads: 'Threads', reddit: 'Reddit', bluesky: 'Bluesky', tiktok: 'TikTok', twitch: 'Twitch',
	instagram: 'Instagram', pixiv: 'Pixiv', tumblr: 'Tumblr', facebook: 'Facebook', youtube: 'YouTube',
};
export type CardIcon = keyof typeof FALLBACK;

let uploaded: Partial<Record<string, string>> = {};
export const icon = (name: CardIcon): string => uploaded['card_' + name] ?? FALLBACK[name];

// The same picture as a web address, or undefined while the icons are unavailable.
export const iconImage = (name: CardIcon): string | undefined => {
	const id = /:(\d+)>$/.exec(uploaded['card_' + name] ?? '')?.[1];
	return id && `https://cdn.discordapp.com/emojis/${id}.png?size=128`;
};

interface ApplicationEmoji { id: string; name: string; }

export const loadCardIcons = async (client: Pick<Client, 'rest' | 'application'>): Promise<void> => {
	uploaded = {};
	try {
		const route = `/applications/${client.application!.id}/emojis` as const;
		const { items } = await client.rest.get(route) as { items: ApplicationEmoji[] };
		const existing = new Map(items.map(item => [item.name, item]));
		const files = (await readdir(DIRECTORY)).filter(file => file.endsWith('.png'));
		for (const file of files) {
			const name = path.basename(file, '.png');
			const emoji = existing.get(name) ?? await client.rest.post(route, {
				body: { name, image: 'data:image/png;base64,' + (await readFile(path.join(DIRECTORY, file))).toString('base64') },
			}) as ApplicationEmoji;
			uploaded[name] = `<:${name}:${emoji.id}>`;
		}
	}
	catch (error) {
		console.warn('Card icons unavailable, standard emojis are used instead: ' + describeError(error));
	}
};
