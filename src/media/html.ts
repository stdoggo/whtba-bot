// Small HTML readers for post texts. Tags that are not listed are dropped.

const ENTITIES = new Map(Object.entries({
	amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ', shy: '',
	lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»', lsaquo: '‹', rsaquo: '›',
	hellip: '…', ndash: '–', mdash: '—', bull: '•', middot: '·', deg: '°', times: '×', divide: '÷', plusmn: '±',
	copy: '©', reg: '®', trade: '™', euro: '€', pound: '£', yen: '¥', cent: '¢', sect: '§', para: '¶', iexcl: '¡', iquest: '¿',
	frac12: '½', frac14: '¼', frac34: '¾', sup2: '²', sup3: '³', larr: '←', rarr: '→', uarr: '↑', darr: '↓', hearts: '♥',
	szlig: 'ß', aelig: 'æ', AElig: 'Æ', oelig: 'œ', OElig: 'Œ', oslash: 'ø', Oslash: 'Ø', inodot: 'ı', imath: 'ı', Idot: 'İ',
}));
// "eacute" is e with an accent: the letter followed by a combining mark.
const ACCENTS = new Map(Object.entries({
	grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303', breve: '\u0306', uml: '\u0308', ring: '\u030a', caron: '\u030c', cedil: '\u0327',
}));
const namedCharacter = (name: string) => {
	const [, letter, accent] = /^([a-z])(\w+)$/i.exec(name) ?? [];
	const mark = ACCENTS.get(accent);
	return ENTITIES.get(name) ?? ENTITIES.get(name.toLowerCase()) ?? (mark && (letter + mark).normalize('NFC'));
};
export const decodeHtml = (text: string) => text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w+));/gi, (whole, hex, dec, name) => {
	if (name) return namedCharacter(name) ?? whole;
	const code = hex ? parseInt(hex, 16) : Number(dec);
	return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});

export const htmlToText = (html: string) => decodeHtml(html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')).trim();

// Shows text literally in Discord: no formatting, mentions or links with a false label.
export const literal = (text: string) => text.split(/(https?:\/\/[^\s)\]]+)/).map((part, i) => i % 2 ? part : part
	.replace(/[\\*_~`|[\]<>]/g, '\\$&')
	.replace(/^(\s*)([#-])/gm, '$1\\$2')).join('');

// The label of a link, from literal text: Discord shows the backslash of "\\_" there, so
// it is only kept where the underscores would otherwise mean italics or underline.
export const linkLabel = (text: string) => {
	const plain = text.replace(/\\_/g, '_');
	return /_.*_(?!\w)|__.*__/.test(plain) ? text : plain;
};

const attribute = (tag: string, name: string) => {
	const value = new RegExp('\\s' + name + '\\s*=\\s*"([^"]*)"', 'i').exec(tag)?.[1];
	return value === undefined ? undefined : decodeHtml(value);
};
const webAddress = (value: string | undefined) => value && /^https?:\/\/[^\s()<>]+$/.test(value) ? value : undefined;

// Bold, headings, links and line breaks as Discord Markdown, plus the images and videos
// in the text. Works on one line of formatting at a time, so a marker never stays open.
export const htmlToMarkdown = (html: string): { text: string; media: string[] } => {
	const media: string[] = [];
	const lines = [''];
	let bold = 0;
	let link: string | undefined;
	for (const [token] of html.matchAll(/<[^>]*>|[^<]+/g)) {
		if (!token.startsWith('<')) {
			const content = literal(decodeHtml(token.replace(/\s+/g, ' ')));
			if (!content.trim()) {
				lines[lines.length - 1] += content;
				continue;
			}
			const [, before, inner, after] = /^(\s*)(.*?)(\s*)$/s.exec(content)!;
			// Discord does not turn a label into a link if it is an address itself.
			const linked = !link ? inner : /^https?:\/\//.test(inner) ? link : '[' + linkLabel(inner) + '](' + link + ')';
			lines[lines.length - 1] += before + (bold ? '**' + linked + '**' : linked) + after;
			continue;
		}
		const [, close, name] = /^<(\/?)(\w*)/.exec(token)!;
		switch (name.toLowerCase()) {
			case 'b': case 'strong': bold = Math.max(0, bold + (close ? -1 : 1)); break;
			case 'h1': case 'h2': case 'h3': case 'h4':
				bold = Math.max(0, bold + (close ? -1 : 1));
				lines.push('', '');
				break;
			case 'p': case 'blockquote': case 'ul': case 'ol': case 'figure': case 'div': lines.push('', ''); break;
			case 'br': lines.push(''); break;
			case 'li': if (!close) lines.push('• '); break;
			case 'a': link = close ? undefined : webAddress(attribute(token, 'href')); break;
			case 'img': {
			// The last srcset entry is the largest version.
				const largest = attribute(token, 'srcset')?.split(',').at(-1)?.trim().split(' ')[0];
				const source = webAddress(largest) ?? webAddress(attribute(token, 'src'));
				if (source) media.push(source);
				break;
			}
			case 'source': {
				const source = webAddress(attribute(token, 'src'));
				if (source) media.push(source);
				break;
			}
		}
	}
	const text = lines.map(line => line.replace(/\*\*\*\*/g, '').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
	return { text, media };
};
