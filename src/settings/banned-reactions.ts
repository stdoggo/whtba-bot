// Emojis that may not be used as reactions anywhere in the server (/ban-reaction).
// Entries are stored as typed: a Unicode emoji, a custom emoji (<:name:id>) or a bare
// custom emoji ID. Custom emojis match by ID, so renaming one does not unban it.

export const MAX_BANNED_REACTIONS = 50;

const CUSTOM_EMOJI = /<a?:\w{1,32}:(\d{17,20})>/g;
const BARE_ID = /^\d{17,20}$/;
// One emoji as Discord sends it: a flag, a keycap, or a pictograph with its skin tone,
// variation selector, tags and zero-width-joined parts (👍🏽, ❤️, 🏳️‍🌈).
const PICTOGRAPH = String.raw`\p{Extended_Pictographic}[️\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*`;
const EMOJI_SEQUENCE = new RegExp(String.raw`\p{Regional_Indicator}{2}|[#*0-9]️?⃣|` +
	PICTOGRAPH + String.raw`(?:‍` + PICTOGRAPH + ')*', 'gu');

// ❤ and ❤️ are the same emoji; Discord sends either form.
const unicodeKey = (emoji: string) => emoji.replace(/️/g, '');

export const emojiKey = (entry: string): string =>
	entry.match(/^<a?:\w+:(\d+)>$/)?.[1] ?? (BARE_ID.test(entry) ? entry : unicodeKey(entry));

export const reactionKey = (emoji: { id?: string | null; name?: string | null }): string | null =>
	emoji.id ?? (emoji.name ? unicodeKey(emoji.name) : null);

// Splits what a member typed into emojis; anything else is reported back as invalid.
export const parseEmojiList = (input: string): { emojis: string[]; invalid: string[] } => {
	const found: { at: number; emoji: string }[] = [];
	const invalid: string[] = [];
	const rest = input.replace(CUSTOM_EMOJI, (match, _id, offset: number) => {
		found.push({ at: offset, emoji: match });
		return ' '.repeat(match.length);
	});
	for (const word of rest.matchAll(/[^\s,]+/g)) {
		if (BARE_ID.test(word[0])) {
			found.push({ at: word.index ?? 0, emoji: word[0] });
			continue;
		}
		const text = word[0].replace(EMOJI_SEQUENCE, (emoji: string, offset: number) => {
			found.push({ at: (word.index ?? 0) + offset, emoji });
			return '';
		});
		if (text) invalid.push(text);
	}
	const seen = new Set<string>();
	const emojis = found.sort((a, b) => a.at - b.at).map(item => item.emoji)
		.filter(emoji => !seen.has(emojiKey(emoji)) && Boolean(seen.add(emojiKey(emoji))));
	return { emojis, invalid };
};

export const addBanned = (list: string[], emojis: string[]) => {
	const next = [...list];
	const keys = new Set(next.map(emojiKey));
	const added: string[] = [];
	const skipped: string[] = [];
	for (const emoji of emojis) {
		if (keys.has(emojiKey(emoji))) continue;
		if (next.length >= MAX_BANNED_REACTIONS) {
			skipped.push(emoji);
			continue;
		}
		keys.add(emojiKey(emoji));
		next.push(emoji);
		added.push(emoji);
	}
	return { list: next, added, skipped };
};

export const removeBanned = (list: string[], emojis: string[]) => {
	const keys = new Set(emojis.map(emojiKey));
	return {
		list: list.filter(entry => !keys.has(emojiKey(entry))),
		removed: list.filter(entry => keys.has(emojiKey(entry))),
	};
};

export const isReactionBanned = (settings: { bannedReactions?: string[] } | null | undefined,
	emoji: { id?: string | null; name?: string | null }): boolean => {
	const list = settings?.bannedReactions;
	if (!list?.length || !emoji) return false;
	const key = reactionKey(emoji);
	return Boolean(key && list.some(entry => emojiKey(entry) === key));
};
