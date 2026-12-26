const assert = require('node:assert/strict');
const { test } = require('node:test');
require('ts-node/register/transpile-only');
const { MessagePayload } = require('discord.js');
const { mediaLinkFromUrl } = require('../src/media/sites');
const { fetchPost } = require('../src/media/posts');
const { cardMessage, isCardMessage } = require('../src/media/cards');
const { handleAutomaticMedia } = require('../src/media/automatic');
const { isReactionAuthorAllowed } = require('../src/settings/bot-reactions');

// Trimmed copies of real responses.
const TWEET = { code: 200, tweet: {
  url: 'https://x.com/user/status/123', text: 'video *text* https://a.b/c_d_e',
  author: { screen_name: 'user', name: 'Some [One]', url: 'https://x.com/user', avatar_url: 'https://pbs.twimg.com/a_200x200.jpg' },
  replies: 0, retweets: 1234, likes: 29, views: 559, created_timestamp: 1798223174,
  media: { all: [{ type: 'video', url: 'https://video.twimg.com/v.mp4?tag=29' }] },
} };
const REDDIT = `<meta property="og:site_name" content="u/Antw87 on r/videos - ⬆️ 14497 | 💬 448" />
<meta content="\\#FF4500" name="theme-color" /><meta property="og:title" content="That small &amp; heart attack." />
<meta property="og:video" content="https://vxreddit.com/redditvideo.mp4?video_url=a&amp;audio_url=b" />
<meta property="og:image" content="https://external-preview.redd.it/x.png" />`;
const TIKTOK = `<meta property="og:title" content="Scout (@scout2015)"/>
<meta property="og:description" content="Scramble up"/><meta property="og:video" content="https://tnktok.com/generate/video/67.mp4"/>
<link rel="alternate" type="application/activity+json" href="https://tnktok.com/users/username/statuses/67"/>`;
const TIKTOK_STATUS = { created_at: '2019-07-27T13:32:38.000Z', content: '<b>❤️ 35.5K 💬 5.7K 🔁 2.3K</b>',
  media_attachments: [{ type: 'video', url: 'https://tnktok.com/generate/video/67' }],
  account: { display_name: 'Scout ☑️', username: 'scout2015', url: 'https://tiktok.com/@scout2015', avatar: 'https://tnktok.com/generate/pfp/5' } };
const BLUESKY = `<meta name="twitter:title" content="Bluesky (@bsky.app)" /><meta property="og:description" content="Hello" />
<link rel="alternate" href="https://bskye.app/oembed?author=&link=x&title=y&provider=%25F0%259F%2592%25AC%25208.8K%2520%25F0%259F%2594%2581%25209.6K%2520%25E2%259D%25A4%25EF%25B8%258F%252063.9K" type="application/json+oembed" />`;
const INSTAGRAM = `<meta property="og:image" content="https://fxig.seria.moe/offload/C/0"/>
<link rel="alternate" type="application/json+oembed" href="https://fxig.seria.moe/oembed?username=instagram&desc=&likescomments="/>
<link rel="alternate" type="application/activity+json" href="https://fxig.seria.moe/users/username/statuses/Q1"/>`;
const FACEBOOK = `<meta property="og:title" content="Facebook"/><meta property="og:description" content="How to Share"/>
<meta property="og:site_name" content="facebed by pi.kt\n⌚ 2014/12/05 15:00:02 UTC+07\n👍 ❤️ 1.32K • 💬 2.79K"/>
<meta property="og:video" content="https://video.xx.fbcdn.net/v.mp4?a=1&amp;b=2"/>`;
const TWITCH = `<meta property="og:title" content="EA - EA Play 2016"><meta property="og:site_name" content="👁️ Views: 30847">
<meta property="og:video" content="https://spoo.me/LJ4fJ3A">
<script id="discord:component-embed" type="application/json">{"component":{"type":17,"components":[{"type":9,"components":[],"accessory":{"type":11,"media":{"url":"https://static-cdn.jtvnw.net/p.png"}}},{"type":12,"items":[{"media":{"url":"http://fxtwitch.seria.moe/m/Clip/0.mp4"}}]},{"type":10,"content":"x \\u003ct:1465767393:f>"}]}}</script>`;

const server = pages => async url => {
  const page = pages[String(url)];
  if (page === undefined) return { ok: false, status: 404, headers: new Headers(), text: async () => '', json: async () => ({}) };
  if (page.redirect) return { ok: false, status: 307, headers: new Headers({ location: page.redirect }), text: async () => '' };
  const text = typeof page === 'string' ? page : JSON.stringify(page);
  return { ok: true, status: 200, headers: new Headers(), text: async () => text, json: async () => JSON.parse(text) };
};
const get = (url, pages) => fetchPost(mediaLinkFromUrl(url), server(pages));

test('X posts carry author, text, media, counts and time', async () => {
  const post = await get('https://x.com/user/status/123?s=20', { 'https://api.fxtwitter.com/status/123': TWEET });
  assert.equal(post.author, 'Some [One]');
  assert.equal(post.handle, '@user');
  assert.equal(post.avatar, 'https://pbs.twimg.com/a_200x200.jpg');
  assert.deepEqual(post.media, ['https://video.twimg.com/v.mp4?tag=29']);
  assert.deepEqual(post.stats, { replies: '0', reposts: '1.2K', likes: '29', views: '559' });
  assert.equal(post.createdAt, 1798223174);
  assert.equal(post.url, 'https://x.com/user/status/123');
});

test('X polls and articles keep the converted link, which shows them in full', async () => {
  for (const extra of [{ poll: { choices: [] } }, { article: { title: 'x' } }]) {
    assert.equal(await get('https://x.com/user/status/123', { 'https://api.fxtwitter.com/status/123': { ...TWEET, tweet: { ...TWEET.tweet, ...extra } } }), null);
  }
});

test('other sites are read from the converter page', async () => {
  const reddit = await get('https://reddit.com/r/videos/comments/6rrwyj/x/', { 'https://vxreddit.com/r/videos/comments/6rrwyj/x/': REDDIT });
  assert.deepEqual([reddit.author, reddit.handle, reddit.title], ['u/Antw87', 'r/videos', 'That small & heart attack.']);
  assert.deepEqual(reddit.media, ['https://vxreddit.com/redditvideo.mp4?video_url=a&audio_url=b'], 'the video, not its cover');
  assert.deepEqual(reddit.stats, { likes: '14.5K', replies: '448' });

  const tiktok = await get('https://www.tiktok.com/@a/video/67', { 'https://tnktok.com/@a/video/67': TIKTOK, 'https://tnktok.com/users/username/statuses/67': TIKTOK_STATUS });
  assert.deepEqual([tiktok.author, tiktok.handle, tiktok.text, tiktok.createdAt], ['Scout ☑️', '@scout2015', 'Scramble up', 1564234358]);
  assert.deepEqual(tiktok.media, ['https://tnktok.com/generate/video/67.mp4']);
  assert.deepEqual(tiktok.stats, { likes: '35.5K', replies: '5.7K', reposts: '2.3K' });

  const bluesky = await get('https://bsky.app/profile/a/post/b', { 'https://bskye.app/profile/a/post/b': BLUESKY });
  assert.deepEqual([bluesky.author, bluesky.handle, bluesky.text], ['Bluesky', '@bsky.app', 'Hello']);
  assert.deepEqual(bluesky.stats, { replies: '8.8K', reposts: '9.6K', likes: '63.9K' });

  const facebook = await get('https://www.facebook.com/reel/1', { 'https://facebed.seria.moe/reel/1': FACEBOOK });
  assert.deepEqual([facebook.author, facebook.text], ['Facebook', 'How to Share']);
  assert.deepEqual(facebook.stats, { likes: '1.32K', replies: '2.79K' });

  const twitch = await get('https://clips.twitch.tv/Clip', { 'https://fxtwitch.seria.moe/clip/Clip': TWITCH });
  assert.deepEqual([twitch.author, twitch.title, twitch.avatar, twitch.createdAt], ['EA', 'EA Play 2016', 'https://static-cdn.jtvnw.net/p.png', 1465767393]);
  assert.deepEqual(twitch.media, ['https://fxtwitch.seria.moe/m/Clip/0.mp4']);
  assert.deepEqual(twitch.stats, { views: '30.8K' });
});

test('Instagram shows every picture of an album, or stays a link', async () => {
  const page = 'https://zzinstagram.com/p/C/';
  const status = { ...TIKTOK_STATUS, content: '', media_attachments: [0, 1, 2].map(i => ({ type: 'image', url: 'https://fxig.seria.moe/offload/C/' + i })) };
  const album = await get('https://www.instagram.com/p/C/', { [page]: INSTAGRAM, 'https://fxig.seria.moe/users/username/statuses/Q1': status });
  assert.equal(album.media.length, 3);
  assert.equal(await get('https://www.instagram.com/p/C/', { [page]: INSTAGRAM }), null, 'album unreadable: do not show only one picture');
  assert.equal(await get('https://www.instagram.com/p/C/', { [page]: '<meta property="og:title" content="Embed failed"><meta property="og:description" content="Post not found">' }), null);
});

test('failures, foreign redirects and native-player sites give no card', async () => {
  assert.equal(await get('https://x.com/user/status/123', {}), null);
  assert.equal(await get('https://clips.twitch.tv/Gone', { 'https://fxtwitch.seria.moe/clip/Gone': { redirect: 'https://clips.twitch.tv/Gone' } }), null);
  assert.equal(await fetchPost(mediaLinkFromUrl('https://x.com/user/status/123'), async () => { throw new Error('timeout'); }), null);
  for (const url of ['https://youtube.com/shorts/AbCdEfGh123', 'https://vimeo.com/123', 'https://fb.watch/abc']) {
    assert.equal(await fetchPost(mediaLinkFromUrl(url), async () => { throw new Error('must not be requested'); }), null, url);
  }
  const evil = TIKTOK.replace('https://tnktok.com/users', 'http://127.0.0.1/users');
  const asked = [];
  await fetchPost(mediaLinkFromUrl('https://www.tiktok.com/@a/video/67'), async url => { asked.push(String(url)); return server({ 'https://tnktok.com/@a/video/67': evil })(url); });
  assert.deepEqual(asked, ['https://tnktok.com/@a/video/67'], 'a page cannot point the bot at another host');
});

const post = (over = {}) => ({ platform: 'x', url: 'https://x.com/u/status/1', author: 'A', handle: '@u', authorUrl: 'https://x.com/u',
  avatar: 'https://a/a.jpg', text: 'hi', media: ['https://v/v.mp4'], stats: { replies: '0', reposts: '0', likes: '28', views: '559' }, createdAt: 100, ...over });
const texts = node => Array.isArray(node) ? node.flatMap(texts) : node && typeof node === 'object'
  ? [...(node.type === 10 ? [node.content] : []), ...Object.values(node).flatMap(texts)] : [];
const containers = posts => cardMessage(posts).components.map(c => c.toJSON());

test('a card is one container: author with avatar, text, media, counts, then site, time and link', () => {
  const [card] = containers([post()]);
  assert.equal(card.type, 17);
  assert.deepEqual(card.components.map(c => c.type), [9, 12, 10, 10]);
  assert.equal(card.components[0].accessory.media.url, 'https://a/a.jpg');
  assert.equal(card.components[0].components[0].content, '**A ([@u](https://x.com/u))**\nhi');
  assert.equal(card.components[1].items[0].media.url, 'https://v/v.mp4');
  assert.equal(card.components[2].content, '💬 0  🔁 0  ❤️ 28  📊 559');
  // Normal text size, and a block of its own so Discord leaves a gap above it.
  assert.equal(card.components[3].content, 'X • <t:100:R> • [Link](https://x.com/u/status/1)');
  assert.ok(texts(containers([post({ platform: 'reddit' })])).at(-2).includes('⬆️ 28'));
  assert.deepEqual(containers([post({ avatar: undefined, media: [] })])[0].components.map(c => c.type), [10, 10, 10]);
  assert.deepEqual(containers([post({ stats: {} })])[0].components.map(c => c.type), [9, 12, 10], 'no empty counts block');
});

test('post text cannot inject formatting, mentions or disguised links; plain links survive', () => {
  const [text] = texts(containers([post({ text: '# *b* [x](https://evil) <@1>\nhttps://a.b/c_d_e' })]));
  assert.ok(text.endsWith('\n\\# \\*b\\* \\[x\\](https://evil) \\<@1\\>\nhttps://a.b/c_d_e'), text);
  assert.deepEqual(cardMessage([post()]).allowedMentions, { parse: [], repliedUser: false });
});

test('three very long posts stay within the message limits', () => {
  const long = post({ text: 'x*'.repeat(9000), quote: { author: 'Q', handle: '@q', text: 'y_'.repeat(9000) }, media: Array(14).fill('https://i/i.jpg') });
  const cards = containers([long, long, long]);
  assert.ok(texts(cards).join('').length <= 4000);
  assert.ok(cards.every(c => c.components.find(x => x.type === 12).items.length === 10));
});

test('the library sends the card unchanged with the components flag', () => {
  const channel = { client: { options: {} } };
  const { body } = MessagePayload.create(channel, cardMessage([post()])).resolveBody();
  assert.equal(body.flags, 32768);
  assert.equal(body.components[0].type, 17);
  assert.equal(body.content, undefined);
  assert.equal(isCardMessage({ flags: { bitfield: 32768 } }), true);
  assert.equal(isCardMessage({ flags: { bitfield: 4 } }), false);
});

const source = (content, sent, fail) => ({ guildId: '123456789012345678', channelId: '123456789012345679', author: { bot: false }, content, embeds: [{}],
  reply: async payload => { if (fail?.(payload)) throw new Error('Invalid Form Body'); sent.push(payload); return { id: String(sent.length), payload }; },
  suppressEmbeds: async () => {} });
const prisma = { serverSettings: { findFirst: async () => ({ settings: { reactToBots: true, mediaHelper: { enabled: true } } }) } };
const fetchFake = async link => link.platform === 'x' ? post() : null;

test('cards and leftover links are two replies; both get reactions', async () => {
  const sent = [], reacted = [];
  const run = (content, extra = {}) => handleAutomaticMedia(source(content, sent, extra.fail), prisma,
    { fetchPost: fetchFake, onConvertedReply: async reply => { reacted.push(reply.id); } });
  await run('https://x.com/u/status/1');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].content, undefined);
  await run('https://x.com/u/status/1 https://vimeo.com/123');
  assert.equal(sent.length, 3);
  assert.equal(sent[2].content, '[`vimeo-123`](https://vimeo.com/123)');
  assert.deepEqual(reacted, ['1', '2', '3']);
});

test('if Discord rejects the card, the converted link is sent as before', async () => {
  const sent = [];
  const warn = console.warn; console.warn = () => {};
  try {
    await handleAutomaticMedia(source('https://x.com/u/status/1', sent, payload => Boolean(payload.components)), prisma, { fetchPost: fetchFake });
  } finally { console.warn = warn; }
  assert.deepEqual(sent.map(p => p.content), ['[`twitter`](https://fxtwitter.com/u/status/1)']);
});

test('votes on the bot\'s own cards count like votes on converted links', () => {
  const own = { id: '7', bot: true };
  assert.equal(isReactionAuthorAllowed(own, '7', { reactToBots: true }, '', true), true);
  assert.equal(isReactionAuthorAllowed(own, '7', { reactToBots: false }, '', true), false);
  assert.equal(isReactionAuthorAllowed(own, '7', { reactToBots: true }, '', false), false);
});
