const assert = require('node:assert/strict');
const { test } = require('node:test');
require('ts-node/register/transpile-only');
const { MessagePayload } = require('discord.js');
const { mediaLinkFromUrl, proxyEmbedLine } = require('../src/media/sites');
const { fetchPost } = require('../src/media/posts');
const { htmlToMarkdown } = require('../src/media/html');
const { loadCardIcons, icon } = require('../src/media/icons');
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
const BSKY_API = 'https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?depth=0&parentHeight=0&uri=at%3A%2F%2Fa.com%2Fapp.bsky.feed.post%2Fb';
const bluesky = embed => ({ thread: { post: { author: { did: 'did:plc:z7', handle: 'bsky.app', displayName: 'Bluesky', avatar: 'https://cdn.bsky.app/a' },
  record: { text: 'Hello', createdAt: '2024-10-17T07:06:51.491Z' }, embed, labels: [], replyCount: 8817, repostCount: 9591, likeCount: 63929 } } });
// The two services behind the Instagram converter: one has the author, one the album.
const INSTAGRAM_DETAILS = `<meta name="twitter:title" content="@kimmy.aikoo"/><meta property="og:description" content="Two for 1"/>
<meta property="og:video" content="/videos/Dg7zMb7B6I9/1?audio=1"/>`;
const INSTAGRAM_ALBUM = `<meta property="og:image" content="https://fxig.seria.moe/offload/C/0"/>
<link rel="alternate" type="application/json+oembed" href="https://fxig.seria.moe/oembed?username=instagram&desc=&likescomments="/>
<link rel="alternate" type="application/activity+json" href="https://fxig.seria.moe/users/username/statuses/Q1"/>`;
const THREADS = `<meta property="og:title" content="@zuck on Threads"><meta property="og:description" content="Longer
text"/><meta name="twitter:card" content="summary" /><meta property="og:image" content="https://scontent.cdninstagram.com/p.jpg" />
<link href="https://local.milanm.cc/oembed?text=%E2%9D%A4%EF%B8%8F%203%2C401%20likes%20%7C%20%F0%9F%92%AC%20882" type="application/json+oembed">`;
// Instagram's own embed page and the Threads post page carry the post as JSON.
const INSTAGRAM_EMBED = 'https://www.instagram.com/p/Dg7zMb7B6I9/embed/captioned/';
const instagramEmbed = media => '<script>s.handle({"contextJSON":' + JSON.stringify(JSON.stringify({ context: {}, gql_data: { shortcode_media: media && {
  shortcode: 'Dg7zMb7B6I9', edge_media_to_caption: { edges: [{ node: { text: 'Two for "1"' } }] }, edge_media_to_comment: { count: 337 }, edge_liked_by: { count: 18497 },
  owner: { username: 'kimmy.aikoo', is_verified: false, profile_pic_url: 'https://scontent.cdninstagram.com/k.jpg' }, ...media } } })) + '});</script>';
const threadsPost = (code, username, over = {}) => ({ code, text_post_app_info: { direct_reply_count: 46, share_info: { quoted_post: null }, ...over.info },
  user: { username, is_verified: true, profile_pic_url: 'https://scontent.cdninstagram.com/' + username + '.jpg' }, like_count: 1790,
  caption: { text: 'text of ' + username }, image_versions2: { candidates: [] }, video_versions: null, carousel_media: null, ...over.post });
const threadsPage = media => '<script type="application/json" data-sjs>{"params":{"code":"DOMD1yDj9M4"}}</script><script type="application/json" data-sjs>' +
  JSON.stringify({ require: [[{ result: { data: { media } } }]] }) + '</script>';
const PIXIV = '<link rel="alternate" type="application/activity+json" href="https://www.phixiv.net/users/2/statuses/288">';
const PIXIV_STATUS = { created_at: '2022-09-30T15:00:00.000Z', account: { username: '', display_name: 'Artist', avatar: 'https://www.phixiv.net/i/a.jpg' },
  content: '<strong><a href="https://www.pixiv.net/en/artworks/1">Title</a></strong><br />by <a href="https://www.pixiv.net/users/2">Artist</a><br />one<br>two<br />#Nilou, #dancer',
  media_attachments: [{ url: 'https://www.phixiv.net/i/p0.jpg' }, { url: 'https://www.phixiv.net/i/p1.jpg' }] };
const TUMBLR_API = 'https://staff.tumblr.com/api/read/json?id=180&debug=1';
const tumblr = post => 'var tumblr_api_read = ' + JSON.stringify({ posts: [{ 'unix-timestamp': 1543858264, tags: ['news'],
  tumblelog: { title: 'Tumblr Staff', avatar_url_512: 'https://64.media.tumblr.com/a.png' }, ...post }] }) + ';\n';
const youtube = attachment => '<script>var ytInitialData = ' + JSON.stringify({ contents: [{ backstagePostRenderer: {
  authorText: { runs: [{ text: 'MrBeast' }] }, authorThumbnail: { thumbnails: [{ url: '//yt3.ggpht.com/s' }, { url: '//yt3.ggpht.com/l' }] },
  authorEndpoint: { browseEndpoint: { canonicalBaseUrl: '/@MrBeast' } }, contentText: { runs: [{ text: 'a ' }, { text: 'b' }] },
  publishedTimeText: { runs: [{ text: '2 days ago (edited)' }] }, voteCount: { simpleText: '181K' }, backstageAttachment: attachment } }] }) + ';</script>';
const FACEBOOK = `<meta property="og:title" content="Facebook"/><meta property="og:description" content="How to Share"/>
<meta property="og:url" content="https://www.facebook.com/reel/1"/><meta property="og:site_name" content="facebed by pi.kt\n⌚ 2014/12/05 15:00:02 UTC+07\n👍 ❤️ 1.32K • 💬 2.79K"/>
<meta property="og:video" content="https://video.xx.fbcdn.net/v.mp4?a=1&amp;b=2"/>`;
const TWITCH = `<meta property="og:title" content="EA - EA Play 2016"><meta property="og:site_name" content="👁️ Views: 30847">
<meta property="og:video" content="https://spoo.me/LJ4fJ3A">
<script id="discord:component-embed" type="application/json">{"component":{"type":17,"components":[{"type":9,"components":[],"accessory":{"type":11,"media":{"url":"https://static-cdn.jtvnw.net/p.png"}}},{"type":12,"items":[{"media":{"url":"http://fxtwitch.seria.moe/m/Clip/0.mp4"}}]},{"type":10,"content":"-# Clipped by [stereotype\\\\_](https://twitch.tv/stereotype_)"}]}}</script>`;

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
  assert.deepEqual(post.stats, { replies: '0', reposts: '1.23K', likes: '29', views: '559' });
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

  const facebook = await get('https://www.facebook.com/reel/1', { 'https://facebed.seria.moe/reel/1': FACEBOOK });
  assert.deepEqual([facebook.author, facebook.text, facebook.createdAt], ['Facebook', 'How to Share', 1417766402]);
  assert.equal(await get('https://www.facebook.com/reel/1', { 'https://facebed.seria.moe/reel/1': '<meta property="og:title" content="Log in or sign up to view"/><meta property="og:description" content="See posts"/>' }), null, 'private post');
  assert.deepEqual(facebook.stats, { likes: '1.32K', replies: '2.79K' });

  const twitch = await get('https://clips.twitch.tv/Clip', { 'https://fxtwitch.seria.moe/clip/Clip': TWITCH });
  assert.deepEqual([twitch.author, twitch.title, twitch.avatar, twitch.clippedBy], ['EA', 'EA Play 2016', 'https://static-cdn.jtvnw.net/p.png', 'stereotype_']);
  assert.deepEqual(twitch.media, ['https://fxtwitch.seria.moe/m/Clip/0.mp4']);
  assert.deepEqual(twitch.stats, { views: '30.85K' });
});

test('Bluesky posts come from its public API; videos from the server hosting the account', async () => {
  const url = 'https://bsky.app/profile/a.com/post/b';
  const post = await get(url, { [BSKY_API]: bluesky({ images: [{ fullsize: 'https://cdn.bsky.app/1' }, { fullsize: 'https://cdn.bsky.app/2' }] }) });
  assert.deepEqual([post.author, post.handle, post.avatar, post.text, post.createdAt], ['Bluesky', '@bsky.app', 'https://cdn.bsky.app/a', 'Hello', 1729148811]);
  assert.deepEqual(post.media, ['https://cdn.bsky.app/1', 'https://cdn.bsky.app/2']);
  assert.deepEqual(post.stats, { replies: '8.82K', reposts: '9.59K', likes: '63.93K' });
  const video = { [BSKY_API]: bluesky({ playlist: 'x', cid: 'baf' }) };
  const directory = { 'https://plc.directory/did:plc:z7': { service: [{ id: '#atproto_pds', serviceEndpoint: 'https://pds.crate.social' }] } };
  const path = '/xrpc/com.atproto.sync.getBlob?did=did%3Aplc%3Az7&cid=baf';
  assert.deepEqual((await get(url, { ...video, ...directory })).media, ['https://pds.crate.social' + path]);
  assert.deepEqual((await get(url, video)).media, ['https://bsky.social' + path]);
  const quote = await get(url, { [BSKY_API]: bluesky({ record: { uri: 'at://did:plc:q/app.bsky.feed.post/r1', author: { did: 'did:plc:q', handle: 'q.com', avatar: 'https://q/a' },
    value: { text: 'quoted' }, embeds: [{ images: [{ fullsize: 'https://q/1' }] }] } }) });
  assert.deepEqual(quote.quote, { url: 'https://bsky.app/profile/q.com/post/r1', author: 'q.com', handle: '@q.com',
    authorUrl: 'https://bsky.app/profile/q.com', avatar: 'https://q/a', text: 'quoted', media: ['https://q/1'] });
  assert.deepEqual(quote.media, [], 'pictures of the quoted post stay with the quote');
});

test('Instagram takes the author from one service and every picture from the other', async () => {
  const url = 'https://www.instagram.com/p/Dg7zMb7B6I9/', path = '/p/Dg7zMb7B6I9/';
  const details = { ['https://eeinstagram.com' + path]: INSTAGRAM_DETAILS };
  const page = { ['https://fxig.seria.moe' + path]: INSTAGRAM_ALBUM };
  // As received: the author, counts and date of this record are placeholders.
  const record = { 'https://fxig.seria.moe/users/username/statuses/Q1': { created_at: '2026-12-26T03:10:07Z', content: '<b>❤️ 0 💬 0</b>',
    account: { username: 'NOT_SET', display_name: '' }, media_attachments: [0, 1, 2].map(i => ({ url: 'https://fxig.seria.moe/offload/C?order=' + i })) } };
  const album = await get(url, { ...details, ...page, ...record });
  assert.deepEqual([album.author, album.handle, album.text, album.media.length], [undefined, '@kimmy.aikoo', 'Two for 1', 3]);
  assert.equal(album.createdAt, 1797262910, 'upload time from the post ID, not the placeholder');
  assert.deepEqual(album.stats, {});
  assert.equal(await get(url, { ...details, ...page }), null, 'album unreadable: do not show only one picture');
  const reel = await get('https://www.instagram.com/reel/Dg7zMb7B6I9/', { 'https://eeinstagram.com/reel/Dg7zMb7B6I9/': INSTAGRAM_DETAILS });
  assert.deepEqual(reel.media, ['https://eeinstagram.com/videos/Dg7zMb7B6I9/1?audio=1']);
});

test('Instagram: its own embed page gives author, picture, counts and media', async () => {
  const reelUrl = 'https://www.instagram.com/reel/Dg7zMb7B6I9/?jplx=MTZr';
  const video = instagramEmbed({ video_url: 'https://scontent.cdninstagram.com/v.mp4', display_url: 'https://cover' });
  // As received for new reels: the author's source does not know them ("Post not found").
  const unknown = { 'https://eeinstagram.com/reel/Dg7zMb7B6I9/': '<meta name="twitter:title" content="fix instagram embeds"/><meta property="og:description" content="Post not found"/>' };
  const reel = await get(reelUrl, { ...unknown, [INSTAGRAM_EMBED]: video });
  assert.deepEqual([reel.handle, reel.avatar, reel.text, reel.createdAt], ['@kimmy.aikoo', 'https://scontent.cdninstagram.com/k.jpg', 'Two for "1"', 1797262910]);
  assert.deepEqual([reel.media, reel.stats], [['https://scontent.cdninstagram.com/v.mp4'], { likes: '18.5K', replies: '337' }]);

  // The converter's addresses do not expire, so they are preferred.
  const converted = { 'https://fxig.seria.moe/reel/Dg7zMb7B6I9/': '<meta property="og:video" content="https://fxig.seria.moe/offload/D/0"/>' };
  assert.deepEqual((await get(reelUrl, { ...unknown, ...converted, [INSTAGRAM_EMBED]: video })).media, ['https://fxig.seria.moe/offload/D/0']);
  const nameless = await get(reelUrl, { ...unknown, ...converted });
  assert.deepEqual([nameless.author, nameless.handle, nameless.media], ['Instagram', undefined, ['https://fxig.seria.moe/offload/D/0']], 'still a card');
  assert.equal(await get(reelUrl, unknown), null);
  assert.equal(await get(reelUrl, { ...unknown, [INSTAGRAM_EMBED]: instagramEmbed(null) }), null);

  const album = instagramEmbed({ display_url: 'https://1', edge_liked_by: { count: -1 }, edge_sidecar_to_children: { edges: [{ node: { display_url: 'https://1' } }, { node: { display_url: 'https://c', video_url: 'https://2' } }] } });
  const post = await get('https://www.instagram.com/p/Dg7zMb7B6I9/', { 'https://fxig.seria.moe/p/Dg7zMb7B6I9/': INSTAGRAM_ALBUM, [INSTAGRAM_EMBED]: album });
  assert.deepEqual(post.media, ['https://1', 'https://2'], 'the whole album although its record is unreadable');
  assert.deepEqual([post.stats.likes, post.stats.replies], [undefined, '337'], 'hidden likes');
});

// Instagram writes a single photo into the page itself, without the JSON.
const INSTAGRAM_PHOTO = `<div class="Embed" data-media-type="GraphImage"><a class="Avatar InsideRing" href="https://www.instagram.com/stories/nasa/"><img src="https://scontent/a.jpg?x=1&amp;y=2" alt="nasa" /></a>
<a class="Username" href="#"><span class="UsernameText">nasa</span><i class="Sprite VerifiedSprite img"><u>Verified</u></i></a>
<img class="EmbeddedMediaImage" alt="Instagram post" src="https://scontent/640.jpg?a=1&amp;b=2" srcset="https://scontent/1440.jpg?a=1&amp;b=2 1440w,https://scontent/640.jpg?a=1&amp;b=2 640w" />
<div class="SocialProof"><a href="#">1,282,949 likes</a></div><div class="Caption"><a class="CaptionUsername" href="#">nasa</a><br /><br />Merry &quot;Christmas&quot;<br />by <a href="/c/">&#064;c</a>.<div class="CaptionComments"><a href="#">View all 5,375 comments</a></div></div></div>
<script>s.handle({"contextJSON":null});</script>`;

test('Instagram: a single photo is a card, from its own page or from the converter', async () => {
  const url = 'https://www.instagram.com/p/Dg7zMb7B6I9/';
  const photo = await get(url, { [INSTAGRAM_EMBED]: INSTAGRAM_PHOTO });
  assert.deepEqual([photo.handle, photo.verified, photo.avatar, photo.text, photo.media],
    ['@nasa', true, 'https://scontent/a.jpg?x=1&y=2', 'Merry "Christmas"\nby @c.', ['https://scontent/1440.jpg?a=1&b=2']]);
  assert.deepEqual(photo.stats, { likes: '1.28M', replies: '5.38K' });
  // The converter's page of a single photo has no record; only an album page has one.
  const single = { 'https://fxig.seria.moe/p/Dg7zMb7B6I9/': '<meta property="og:image" content="https://fxig.seria.moe/offload/C/0"/>' };
  assert.deepEqual((await get(url, { ...single, 'https://eeinstagram.com/p/Dg7zMb7B6I9/': INSTAGRAM_DETAILS })).media, ['https://fxig.seria.moe/offload/C/0']);
  assert.equal(await get(url, { [INSTAGRAM_EMBED]: INSTAGRAM_PHOTO.replace('GraphImage', 'GraphVideo') }), null, 'the cover of a video is not the post');
  const uncounted = INSTAGRAM_PHOTO.replace('1,282,949', '0').replace(/<div class="Caption">.*<\/div><\/div>/, '');
  assert.deepEqual((await get(url, { [INSTAGRAM_EMBED]: uncounted })).stats, { likes: undefined, replies: undefined }, 'zero means not told');
});

test('addresses with a user name or an extra part lead to the same post', async () => {
  const fixed = url => mediaLinkFromUrl(url)?.fixed;
  assert.equal(fixed('https://www.instagram.com/dr.pop_kins/reel/DhXfiS-Kw4W/?igsh=x'), 'https://zzinstagram.com/reel/DhXfiS-Kw4W/');
  assert.equal(fixed('https://www.instagram.com/nasa/p/DhXfiS-Kw4W'), 'https://zzinstagram.com/p/DhXfiS-Kw4W');
  assert.equal(fixed('https://www.instagram.com/p/DhXfiS-Kw4W/media/'), 'https://zzinstagram.com/p/DhXfiS-Kw4W/');
  assert.match(proxyEmbedLine(mediaLinkFromUrl('https://www.instagram.com/nasa/p/DhXfiS-Kw4W')), /^\[`instagram-DhXfiS-Kw4W`\]/);
  for (const path of ['reels/audio/123', 'nasa', 'nasa/reels/', 'stories/nasa/123', 'explore/tags/p']) assert.equal(fixed('https://www.instagram.com/' + path), undefined, path);
  assert.equal(fixed('https://www.threads.com/@a.b/post/DOMD1yDj9M4/media?x=1'), 'https://fixthreads.seria.moe/@a.b/post/DOMD1yDj9M4');
  assert.equal(fixed('https://www.threads.com/t/DOMD1yDj9M4/'), 'https://fixthreads.seria.moe/t/DOMD1yDj9M4');
  const post = await get('https://www.threads.com/@zuck/post/DOMD1yDj9M4/media', { 'https://www.threads.com/@zuck/post/DOMD1yDj9M4': threadsPage(threadsPost('DOMD1yDj9M4', 'zuck')) });
  assert.deepEqual([post.avatar, post.createdAt], ['https://scontent.cdninstagram.com/zuck.jpg', 1757006319]);
});

test('a source that does not answer does not hold back a complete post', { timeout: 8000 }, async () => {
  const stalling = pages => (url, init) => pages[String(url)] ? server(pages)(url)
    : new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
  const timed = async (url, pages) => { const start = Date.now(); const post = await fetchPost(mediaLinkFromUrl(url), stalling(pages)); return [post, Date.now() - start]; };
  const reel = 'https://www.instagram.com/reel/Dg7zMb7B6I9/', threads = 'https://www.threads.com/@zuck/post/DOMD1yDj9M4';
  const own = { [INSTAGRAM_EMBED]: instagramEmbed({ video_url: 'https://v' }) }, video = { 'https://fxig.seria.moe/reel/Dg7zMb7B6I9/': '<meta property="og:video" content="https://f"/>' };
  const [both, ownOnly, helpers, page, converted] = await Promise.all([
    timed(reel, { ...own, ...video }), timed(reel, own), timed(reel, { ...video, 'https://eeinstagram.com/reel/Dg7zMb7B6I9/': INSTAGRAM_DETAILS }),
    timed(threads, { [threads]: threadsPage(threadsPost('DOMD1yDj9M4', 'zuck')) }), timed(threads, { 'https://fixthreads.seria.moe/@zuck/post/DOMD1yDj9M4': THREADS }),
  ]);
  assert.ok(both[1] < 500 && page[1] < 500, 'nothing more to wait for');
  assert.ok(ownOnly[1] < 1000, 'the converter only gives a more lasting address');
  assert.ok([helpers, converted].every(([, ms]) => ms > 1500 && ms < 5000), 'a short wait for the better source');
  assert.deepEqual([both, ownOnly, helpers].map(([post]) => post.media[0]), ['https://f', 'https://v', 'https://f']);
  assert.deepEqual([page[0].handle, converted[0].handle], ['@zuck', '@zuck']);
});

test('Threads: the rest of the long page is not waited for once the post is there', { timeout: 5000 }, async () => {
  const url = 'https://www.threads.com/@zuck/post/DOMD1yDj9M4';
  const bytes = new TextEncoder().encode(threadsPage(threadsPost('DOMD1yDj9M4', 'zuck', { post: { caption: { text: 'ğ🎄' } } })));
  let cancelled = false;
  const body = new ReadableStream({
    // Small pieces, which also cut characters in two; then the page never ends.
    start: controller => { for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7)); },
    cancel: () => { cancelled = true; },
  });
  const post = await fetchPost(mediaLinkFromUrl(url), async asked => String(asked) === url ? new Response(body) : new Response('', { status: 404 }));
  assert.deepEqual([post.handle, post.text, cancelled], ['@zuck', 'ğ🎄', true]);
});

test('Threads: the post page gives the picture, every album item and the quoted post', async () => {
  const url = 'https://www.threads.net/@mosseri/post/DOMD1yDj9M4?xmt=1', page = 'https://www.threads.com/@mosseri/post/DOMD1yDj9M4';
  const image = n => ({ image_versions2: { candidates: [{ url: 'https://i/large' + n }, { url: 'https://i/small' }] } });
  const quoted = threadsPost('Dg8F-OIHbPB', 'edits', { post: image('Q') });
  const quote = await get(url, { [page]: threadsPage(threadsPost('DOMD1yDj9M4', 'mosseri', { info: { share_info: { quoted_post: quoted } } })) });
  assert.deepEqual([quote.handle, quote.verified, quote.avatar, quote.text, quote.media], ['@mosseri', true, 'https://scontent.cdninstagram.com/mosseri.jpg', 'text of mosseri', []]);
  assert.deepEqual([quote.stats, quote.createdAt], [{ replies: '46', likes: '1.79K' }, 1757006319]);
  assert.deepEqual(quote.quote, { url: 'https://www.threads.com/@edits/post/Dg8F-OIHbPB', handle: '@edits', authorUrl: 'https://www.threads.com/@edits',
    avatar: 'https://scontent.cdninstagram.com/edits.jpg', text: 'text of edits', media: ['https://i/largeQ'] });

  const album = await get(url, { [page]: threadsPage(threadsPost('DOMD1yDj9M4', 'mosseri', { post: { ...image(0), carousel_media: [image(1), { ...image(2), video_versions: [{ url: 'https://v/2' }] }] } })) });
  assert.deepEqual([album.media, album.quote], [['https://i/large1', 'https://v/2'], undefined]);
  const link = await get(url, { [page]: threadsPage(threadsPost('DOMD1yDj9M4', 'mosseri', { info: { link_preview_attachment: { url: 'https://l.threads.com/?u=https%3A%2F%2Fa.b%2Fc&e=1' } } })) });
  assert.equal(link.text, 'text of mosseri\nhttps://a.b/c');
  const media = async info => (await get(url, { [page]: threadsPage(threadsPost('DOMD1yDj9M4', 'mosseri', { info })) })).media;
  const preview = { url: 'https://www.instagram.com/reel/A/', image_url: 'https://i/preview' };
  assert.deepEqual(await media({ link_preview_attachment: preview }), ['https://i/preview']);
  assert.deepEqual(await media({ link_preview_attachment: preview, linked_inline_media: { ...image(3), video_versions: [{ url: 'https://v/3' }] } }), ['https://v/3'], 'a shared Instagram post');

  // Without the page data the converter is used; it writes the quote into the text.
  const drawn = THREADS.replace('Longer\ntext', 'own\n\n↪ Quoting @edits\nHi\nthere');
  const fallback = await get(url, { [page]: '<html></html>', 'https://fixthreads.seria.moe/@mosseri/post/DOMD1yDj9M4': drawn });
  assert.deepEqual([fallback.text, fallback.quote], ['own', { handle: '@edits', authorUrl: 'https://www.threads.com/@edits', text: 'Hi\nthere', media: [] }]);
});

test('X: polls and articles of a quoted post are shown', async () => {
  const quoting = async quote => (await get('https://x.com/user/status/123', { 'https://api.fxtwitter.com/status/123': { ...TWEET, tweet: { ...TWEET.tweet, quote: { ...TWEET.tweet, media: undefined, ...quote } } } })).quote;
  const poll = await quoting({ text: 'Step down?', poll: { total_votes: 17502391, choices: [{ label: 'Yes', percentage: 57.5 }, { label: 'No', percentage: 42.5 }] } });
  assert.equal(poll.text, 'Step down?\n\n• Yes: 57.5%\n• No: 42.5%\n17.5M votes');
  const article = { title: 'A title', preview_text: 'First lines', cover_media: { media_info: { original_img_url: 'https://pbs.twimg.com/c.jpg' } } };
  const shown = await quoting({ text: 'https://x.com/i/article/1', article });
  assert.deepEqual([shown.text, shown.media], ['A title\n\nFirst lines', ['https://pbs.twimg.com/c.jpg']]);
  assert.equal((await quoting({ text: 'Read this', article: { title: 'A title' } })).text, 'Read this\n\nA title');
});

test('Facebook: likes with any reactions, group posts and old addresses', async () => {
  const stats = async line => (await get('https://www.facebook.com/reel/1', { 'https://facebed.seria.moe/reel/1': FACEBOOK.replace('👍 ❤️ 1.32K • 💬 2.79K', line) })).stats;
  assert.deepEqual(await stats('😂 👍 415 • 💬 15 • 🔁 9'), { likes: '415', replies: '15', reposts: '9' });
  assert.deepEqual(await stats('🥰 1.3K • 💬 0 • 🔁 0'), { likes: '1.3K', replies: '0', reposts: '0' });
  assert.deepEqual(await stats('💬 15 • 🔁 9'), { replies: '15', reposts: '9' }, 'no reactions, no likes');
  const fixed = url => mediaLinkFromUrl(url)?.fixed;
  assert.equal(fixed('https://www.facebook.com/groups/87/permalink/24/?mibextid=x'), 'https://facebed.seria.moe/groups/87/posts/24/');
  assert.equal(fixed('https://www.facebook.com/groups/87/posts/24/'), 'https://facebed.seria.moe/groups/87/posts/24/');
  for (const page of ['story', 'permalink']) {
    const url = `https://m.facebook.com/${page}.php?story_fbid=pfbid02A&id=4&mibextid=x`;
    assert.equal(fixed(url), 'https://facebed.seria.moe/4/posts/pfbid02A');
    assert.match(proxyEmbedLine(mediaLinkFromUrl(url)), /^\[`facebook-pfbid02A`\]/);
  }
  assert.match(proxyEmbedLine(mediaLinkFromUrl('https://www.facebook.com/groups/87/permalink/24/')), /^\[`facebook-24`\]/);
  for (const path of ['groups/87', 'groups/87/permalink/', 'story.php?id=4', 'story.php?story_fbid=../x&id=4']) assert.equal(fixed('https://www.facebook.com/' + path), undefined, path);
});

test('Threads, Pixiv, Tumblr and YouTube community posts', async () => {
  const threads = await get('https://www.threads.net/@zuck/post/DOMD1yDj9M4?x=1', { 'https://fixthreads.seria.moe/@zuck/post/DOMD1yDj9M4': THREADS });
  assert.deepEqual([threads.handle, threads.text, threads.avatar, threads.createdAt], ['@zuck', 'Longer\ntext', 'https://scontent.cdninstagram.com/p.jpg', 1757006319]);
  assert.deepEqual([threads.media, threads.stats], [[], { replies: '882', likes: '3.4K' }], 'the profile picture is not post media');

  const pixivPages = tags => ({ 'https://www.phixiv.net/en/artworks/1': PIXIV,
    'https://www.phixiv.net/api/v1/statuses/288': { ...PIXIV_STATUS, content: PIXIV_STATUS.content + tags } });
  const pixiv = await get('https://www.pixiv.net/en/artworks/1', pixivPages(''));
  assert.deepEqual([pixiv.author, pixiv.authorUrl, pixiv.title, pixiv.text], ['Artist', 'https://www.pixiv.net/users/2', 'Title', 'one\ntwo']);
  assert.deepEqual([pixiv.media.length, pixiv.sensitive], [2, false]);
  assert.equal((await get('https://www.pixiv.net/en/artworks/1', pixivPages(', #R-18'))).sensitive, true);
  const counted = await get('https://www.pixiv.net/en/artworks/1', { ...pixivPages(''),
    'https://www.pixiv.net/ajax/illust/1': { body: { likeCount: 16593, bookmarkCount: 25967, commentCount: 29, viewCount: 120646, xRestrict: 1 } } });
  assert.deepEqual([counted.stats, counted.sensitive], [{ likes: '16.59K', bookmarks: '25.97K', replies: '29', views: '120.65K' }, true]);

  const regular = tumblr({ type: 'regular', 'regular-title': 'Better *Tumblr*', 'regular-body': '<p>We <b>changed<br/></b> <a href="https://t.co/x">the rules</a>.</p>' +
    '<figure><img src="https://64.media/s640.png" srcset="https://64.media/s100.png 100w, https://64.media/s1280.png 1280w"/></figure>' });
  for (const url of ['https://www.tumblr.com/staff/180/slug', 'https://staff.tumblr.com/post/180/slug', 'https://www.tumblr.com/blog/view/staff/180']) {
    const post = await get(url, { [TUMBLR_API]: regular });
    assert.deepEqual([post.author, post.authorUrl, post.avatar, post.tags, post.createdAt],
      ['Tumblr Staff', 'https://staff.tumblr.com/', 'https://64.media.tumblr.com/a.png', ['news'], 1543858264], url);
    assert.equal(post.markdown, '**Better \\*Tumblr\\***\n\nWe **changed**\n[the rules](https://t.co/x).');
    assert.deepEqual(post.media, ['https://64.media/s1280.png']);
  }
  const photos = await get('https://www.tumblr.com/staff/180', { [TUMBLR_API]: tumblr({ type: 'photo', 'photo-caption': '', photos: [{ 'photo-url-1280': 'https://p/1' }, { 'photo-url-1280': 'https://p/2' }] }) });
  assert.deepEqual(photos.media, ['https://p/1', 'https://p/2']);
  const drawn = { 'https://tpmblr.com/staff/180': '<meta property="og:image" content="https://tpmblr.com/r.png"/>' };
  for (const pages of [drawn, { ...drawn, [TUMBLR_API]: tumblr({ type: 'answer' }) }]) {
    assert.deepEqual((await get('https://www.tumblr.com/staff/180', pages)).media, ['https://tpmblr.com/r.png'], 'drawn by the converter');
  }

  const id = 'Ugkx2lkCYp85jak0n5z7';
  const image = n => ({ backstageImageRenderer: { image: { thumbnails: [{ url: 'https://yt3/small' + n }, { url: 'https://yt3/large' + n }] } } });
  const page = attachment => ({ ['https://www.youtube.com/post/' + id + '?hl=en']: youtube(attachment) });
  const community = await get('https://www.youtube.com/channel/UC1/community?lb=' + id, page({ postMultiImageRenderer: { images: [image(1), image(2)] } }));
  assert.deepEqual([community.author, community.text, community.avatar, community.url],
    ['MrBeast', 'a b', 'https://yt3.ggpht.com/l', 'https://www.youtube.com/post/' + id]);
  assert.deepEqual(community.media, ['https://yt3/large1', 'https://yt3/large2']);
  assert.equal(await get('https://www.youtube.com/post/' + id, page({ pollRenderer: {} })), null);
});

test('profiles and home pages of the new sites are not converted', () => {
  for (const url of ['https://www.threads.com/@zuck', 'https://www.pixiv.net/en/users/2', 'https://www.tumblr.com/staff', 'https://staff.tumblr.com/',
    'https://www.youtube.com/@MrBeast/community', 'https://www.youtube.com/watch?v=AbCdEfGh123']) assert.equal(mediaLinkFromUrl(url), null, url);
});

test('a source that fails for a moment is asked again; the reason for a missing card is logged', async () => {
  const link = mediaLinkFromUrl('https://x.com/u/status/1');
  const tweet = JSON.stringify({ tweet: { url: 'https://x.com/u/status/1', text: 'hi', author: { name: 'U', screen_name: 'u' } } });
  const run = async answers => {
    let asked = 0;
    const logged = [];
    const warn = console.warn; console.warn = line => logged.push(line);
    try {
      const post = await fetchPost(link, async url => {
        if (String(url).includes('vxtwitter')) return new Response('', { status: 404 });
        const answer = answers[Math.min(asked++, answers.length - 1)];
        if (answer instanceof Error) throw answer;
        return new Response(answer === 200 ? tweet : '{}', { status: answer });
      });
      return { text: post?.text, asked, log: logged.join() };
    } finally { console.warn = warn; }
  };
  const reset = new TypeError('fetch failed', { cause: new Error('read ECONNRESET') });
  assert.deepEqual(await run([500, 200]), { text: 'hi', asked: 2, log: '' });
  assert.deepEqual(await run([reset, 429, 200]), { text: 'hi', asked: 3, log: '' });
  const down = await run([500]);
  assert.deepEqual([down.text, down.asked], [undefined, 3]);
  assert.match(down.log, /\(x\).*api\.fxtwitter\.com 500/);
  assert.match((await run([reset])).log, /api\.fxtwitter\.com .*ECONNRESET/);
  const missing = await run([404]);
  assert.deepEqual([missing.text, missing.asked], [undefined, 1], 'a deleted post is not asked again');
});

test('X: the second source gives the card when the first one does not answer', { timeout: 8000 }, async () => {
  const link = mediaLinkFromUrl('https://x.com/u/status/1');
  const base = { user_name: 'U', user_screen_name: 'u', user_profile_image_url: 'https://pbs/7_normal.jpg', tweetID: '1', text: 'hi', replies: 8, retweets: 37,
    likes: 844, date_epoch: 5, possibly_sensitive: true, article: null, qrt: null, pollData: { options: [] },
    media_extended: [{ id_str: '3', type: 'video', url: 'https://video/v.mp4' }, { type: 'image', url: 'https://link/preview.jpg' }] };
  const stalls = signal => new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason)); });
  const read = async (second, first = stalls) => {
    const started = Date.now();
    const post = await fetchPost(link, async (url, { signal }) => String(url).includes('vxtwitter') ? new Response(JSON.stringify(second)) : first(signal));
    return [post, Date.now() - started];
  };
  const poll = { options: [{ name: 'yes', votes: 3, percent: 75 }, { name: 'no', votes: 1, percent: 25 }] };
  const [[post, ms], [quoting], [article]] = await Promise.all([
    read(base), read({ ...base, qrt: { ...base, tweetID: '2', pollData: poll } }), read({ ...base, qrt: { ...base, text: 'T', article: { title: 'T', preview_text: 'P', image: 'https://cover' } } }),
  ]);
  assert.ok(ms > 1500 && ms < 3000, 'a short wait for the first source');
  assert.deepEqual(JSON.parse(JSON.stringify(post)), { url: 'https://x.com/u/status/1', author: 'U', handle: '@u', authorUrl: 'https://x.com/u', avatar: 'https://pbs/7_200x200.jpg',
    verified: false, text: 'hi', media: ['https://video/v.mp4'], sensitive: true, stats: { replies: '8', reposts: '37', likes: '844' }, createdAt: 5, platform: 'x' });
  assert.deepEqual([quoting.quote.url, quoting.quote.text], ['https://x.com/u/status/2', 'hi\n\n• yes: 75%\n• no: 25%\n4 votes']);
  assert.deepEqual([article.quote.text, article.quote.media.at(-1)], ['T\n\nP', 'https://cover']);
  // A post the first source does not know needs no wait; polls still use the converted link.
  const missing = async () => new Response('', { status: 404 });
  const [known, fast] = await read(base, missing);
  assert.ok(known && fast < 500);
  const warn = console.warn; console.warn = () => {};
  try { assert.equal((await read({ ...base, pollData: poll }, missing))[0], null); }
  finally { console.warn = warn; }
});

test('X: posts in other languages are shown in English, with their language named', { timeout: 8000 }, async () => {
  const link = mediaLinkFromUrl('https://x.com/u/status/1');
  const full = (over = {}) => ({ url: 'https://x.com/u/status/1', text: 'guten Morgen', lang: 'de', author: { name: 'U', screen_name: 'u' }, views: 5, ...over });
  const other = (text, over = {}) => ({ user_name: 'U', user_screen_name: 'u', tweetID: '1', text: 'guten Morgen', lang: 'de',
    translation: text && { source_language: 'DE', destination_language: 'EN', text }, ...over });
  const asked = [];
  const read = async (first, second, delay = 100) => {
    const started = Date.now();
    const post = await fetchPost(link, async url => {
      asked.push(String(url));
      if (!String(url).includes('vxtwitter')) return first ? new Response(JSON.stringify({ tweet: first })) : new Response('', { status: 404 });
      await new Promise(resolve => setTimeout(resolve, delay));
      return new Response(JSON.stringify(second));
    });
    return [post, Date.now() - started];
  };
  const [[post, ms], [quoting], [backup], [failed], [, turkish], [late, lateMs], [english, englishMs]] = await Promise.all([
    read(full({ raw_text: { facets: [{ type: 'url', original: 'https://t.co/a', replacement: 'https://a.de/x' }, { type: 'hashtag' }] } }), other('good morning https://t.co/a')),
    read(full({ text: 'evet', lang: 'tr', quote: full({ lang: 'ja', text: 'おはよう' }) }),
      other(null, { text: 'evet', lang: 'tr', qrt: other('good morning', { translation: { source_language: 'ja', destination_language: 'EN', text: 'good morning' } }) })),
    read(null, other('good morning')),
    read(full(), other(null)),
    read(full({ text: 'günaydın', lang: 'tr' }), other(null), 1000),
    read(full(), other('good morning'), 4000),
    read(full({ text: 'good morning', lang: 'en' }), other('good morning', { text: 'good morning', lang: 'en' }), 1000),
  ]);
  assert.ok(asked.includes('https://api.vxtwitter.com/i/status/1/en'));
  assert.deepEqual([post.text, post.translatedFrom, post.stats.views], ['good morning https://a.de/x', 'German', '5']);
  assert.ok(ms >= 90 && ms < 1000);
  assert.deepEqual([quoting.text, quoting.quote.text, quoting.translatedFrom], ['evet', 'good morning', 'Japanese']);
  assert.deepEqual([backup.text, backup.translatedFrom], ['good morning', 'German']);
  assert.deepEqual([failed.text, failed.translatedFrom], ['guten Morgen', undefined]);
  assert.ok(turkish < 500, 'a Turkish post does not wait');
  assert.deepEqual([english.text, english.translatedFrom, englishMs < 500], ['good morning', undefined, true], 'English is not translated');
  assert.deepEqual([late.text, late.translatedFrom], ['guten Morgen', undefined]);
  assert.ok(lateMs > 1500 && lateMs < 3000, 'a slow translation is not waited for');
  const footer = texts(containers([post])).at(-1);
  assert.equal(footer, '-# X • [Link](https://x.com/u/status/1) • Translated from German');
});

test('X: Community Notes are shown below the post, with their links', async () => {
  const text = 'Not *true*.\n\na.com/2023/04/14/non…';
  const note = { text, entities: [{ fromIndex: 13, toIndex: text.length, ref: { url: 'https://t.co/abc' } }, { fromIndex: 0, toIndex: 5, ref: { url: 'javascript:x' } }] };
  const link = mediaLinkFromUrl('https://x.com/u/status/1');
  const read = body => fetchPost(link, async url => String(url).includes('vxtwitter') === Boolean(body.user_name) ? new Response(JSON.stringify(body)) : new Response('', { status: 404 }));
  const media = { all: [{ url: 'https://v/v.mp4' }] };
  const full = await read({ tweet: { url: 'https://x.com/u/status/1', text: 'x', lang: 'tr', author: { name: 'U', screen_name: 'u' }, media, community_note: note, quote: { text: 'q', author: { name: 'Q', screen_name: 'q' } } } });
  const [card] = containers([full]);
  assert.deepEqual(card.components.map(c => c.type), [10, 10, 12, 14, 10, 14, 10, 10]);
  assert.equal(card.components[4].content, '>>> **Community Note**\n\nNot \\*true\\*.\n\n[a.com/2023/04/14/non…](https://t.co/abc)');
  const backup = await read({ user_name: 'U', user_screen_name: 'u', tweetID: '1', text: 'x', communityNote: text });
  assert.ok(texts(containers([backup])).includes('>>> **Community Note**\n\nNot \\*true\\*.\n\na.com/2023/04/14/non…'));
  const long = { ...full, text: 'a'.repeat(9000), quote: { ...full.quote, text: 'b'.repeat(9000) }, communityNote: { text: 'c'.repeat(9000), markdown: 'c'.repeat(9000) } };
  for (const posts of [[long], [long, long], [long, long, long]]) {
    const all = texts(containers(posts));
    assert.ok(all.join('').length <= 4000 && all.filter(x => x.includes('Community Note')).every(x => x.length > 60), String(all.join('').length));
  }
});

test('X: GIFs are real GIFs, or stay videos if the converter fails', { timeout: 8000 }, async () => {
  const link = mediaLinkFromUrl('https://x.com/u/status/1');
  const gif = name => ({ type: 'gif', url: 'https://video.twimg.com/tweet_video/' + name + '.mp4' });
  const tweet = { url: 'https://x.com/u/status/1', text: 'x', lang: 'tr', author: { name: 'U', screen_name: 'u' },
    media: { all: [gif('Ab-_1'), { type: 'video', url: 'https://video.twimg.com/v.mp4' }] }, quote: { text: 'q', author: { name: 'Q', screen_name: 'q' }, media: { all: [gif('Q')] } } };
  const read = async answer => {
    const post = await fetchPost(link, async url => String(url).startsWith('https://gif.') ? answer() : String(url).includes('vxtwitter')
      ? new Response('', { status: 404 }) : new Response(JSON.stringify({ tweet })));
    return [...post.media, ...post.quote.media];
  };
  const videos = ['https://video.twimg.com/tweet_video/Ab-_1.mp4', 'https://video.twimg.com/v.mp4', 'https://video.twimg.com/tweet_video/Q.mp4'];
  const [good, page, failing, silent] = await Promise.all([
    read(() => new Response('GIF89a', { headers: { 'content-type': 'image/gif' } })), read(() => new Response('<html>', { headers: { 'content-type': 'text/html' } })),
    read(() => new Response('', { status: 530 })), read(() => new Promise(() => {})),
  ]);
  assert.deepEqual(good, ['https://gif.fxtwitter.com/tweet_video/Ab-_1.gif', 'https://video.twimg.com/v.mp4', 'https://gif.fxtwitter.com/tweet_video/Q.gif']);
  assert.deepEqual([page, failing, silent], [videos, videos, videos]);
});

test('Instagram: a video missing from the embed page is read from the post page', async () => {
  const link = mediaLinkFromUrl('https://www.instagram.com/reel/DhXfiS-Kw4W/');
  const page = post => '<script type="application/json">' + JSON.stringify({ a: [{ code: 'other', video_versions: [{ url: 'https://no' }] }, { b: { code: 'DhXfiS-Kw4W', ...post } }] }) + '</script>';
  const read = async (media, answers) => {
    const asked = [];
    const post = await fetchPost(link, async url => {
      const { hostname, pathname } = new URL(String(url));
      if (hostname !== 'www.instagram.com') return hostname === 'fxig.seria.moe' ? new Response('<meta property="og:video" content="https://fxig.seria.moe/offload/x/0.mp4"/>') : new Response('', { status: 404 });
      if (pathname.includes('/embed/')) return new Response(instagramEmbed(media));
      asked.push(pathname);
      return answers[asked.length - 1] ?? new Response('', { status: 404 });
    });
    return [post.media, asked, post.handle];
  };
  const cover = { is_video: true, display_url: 'https://cover' };
  const video = { video_versions: [{ url: 'https://v.mp4' }], image_versions2: { candidates: [{ url: 'https://cover' }] } };
  assert.deepEqual(await read(cover, [new Response(page(video))]), [['https://v.mp4'], ['/p/DhXfiS-Kw4W/'], '@kimmy.aikoo']);
  const login = () => new Response('', { status: 302, headers: { location: 'https://login.example/' } });
  assert.deepEqual((await read(cover, [login(), new Response(page(video))])).slice(0, 2), [['https://v.mp4'], ['/p/DhXfiS-Kw4W/', '/reel/DhXfiS-Kw4W/']]);
  assert.deepEqual((await read(cover, [login(), login()]))[0], ['https://cover'], 'the cover is better than an address that leads nowhere');
  const album = { edge_sidecar_to_children: { edges: [{ node: { is_video: false, display_url: 'https://1' } }, { node: cover }] } };
  assert.deepEqual((await read(album, [new Response(page({ carousel_media: [{ image_versions2: { candidates: [{ url: 'https://1' }] } }, video] }))]))[0], ['https://1', 'https://v.mp4']);
  assert.deepEqual((await read({ is_video: true, video_url: 'https://own.mp4', display_url: 'https://cover' }, []))[1], [], 'not asked without need');
});

test('underscores in linked names are shown without a backslash', () => {
  const name = handle => texts(containers([post({ handle })]))[0];
  assert.equal(name('@p1nkempress_'), '**A ([@p1nkempress_](https://x.com/u))**');
  assert.equal(name('@a_b_c'), '**A ([@a_b_c](https://x.com/u))**');
  assert.equal(name('@_a_'), '**A ([@\\_a\\_](https://x.com/u))**', 'would be italics');
  assert.equal(name('@__a__b'), '**A ([@\\_\\_a\\_\\_b](https://x.com/u))**', 'would be underlined');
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

test('a card is one container: author, text, media, counts, then site, time and link', () => {
  const [card] = containers([post()]);
  assert.equal(card.type, 17);
  assert.deepEqual(card.components.map(c => c.type), [9, 12, 10, 10]);
  assert.equal(card.components[0].accessory.media.url, 'https://a/a.jpg');
  assert.deepEqual(card.components[0].components.map(c => c.content), ['**A ([@u](https://x.com/u))**', 'hi']);
  assert.equal(card.components[1].items[0].media.url, 'https://v/v.mp4');
  assert.equal(card.components[2].content, '-# 💬 0  🔁 0  ❤️ 28  📊 559');
  assert.equal(card.components[3].content, '-# X • <t:100:R> • [Link](https://x.com/u/status/1)');
  assert.deepEqual(containers([post({ avatar: undefined, media: [] })])[0].components.map(c => c.type), [10, 10, 10, 10]);
  assert.deepEqual(containers([post({ stats: {} })])[0].components.map(c => c.type), [9, 12, 10], 'no empty counts block');
});

test('each site has its own heading, counts and footer', () => {
  const show = over => texts(containers([post({ text: undefined, media: [], stats: { likes: '5', replies: '2', reposts: '1', views: '9' }, ...over })]));
  assert.deepEqual(show({ platform: 'reddit', author: 'u/a', handle: 'r/b', title: 'T' }).slice(0, 3), ['**r/b** • Posted by u/a', '## T', '⬆️ 5 upvotes • 💬 2 comments']);
  assert.deepEqual(show({ platform: 'instagram', author: undefined }).slice(0, 2), ['**[@u](https://x.com/u)**', '-# ❤️ 5 💬 2']);
  assert.deepEqual(show({ platform: 'tiktok' }).slice(0, 2), ['**A** (**[@u](https://x.com/u)**)', '-# ❤️ 5  💬 2  ↪️ 1']);
  assert.equal(show({ platform: 'bluesky' })[1], '-# 💬 2  🔁 1  ❤️ 5  📊 9');
  assert.equal(show({ platform: 'facebook' })[1], '-# 👍 5 💬 2');
  assert.equal(show({ platform: 'threads' })[1], '-# 💬 2  ❤️ 5');
  assert.equal(show({ platform: 'youtube' })[1], '-# 👍 5');
  assert.equal(show({ verified: true })[0], '**A ([@u](https://x.com/u))** ☑️');
  assert.deepEqual(show({ platform: 'twitch', handle: undefined, authorUrl: undefined, title: 'T', clippedBy: 'b_' }),
    ['**A**', '## T', '-# Twitch • 9 Views • Clipped by b\\_ • [Link](https://x.com/u/status/1)']);
  assert.deepEqual(show({ platform: 'pixiv', handle: undefined, title: 'T', text: 'd', stats: { bookmarks: '3' } }),
    ['**[A](https://x.com/u)**\n\n**T**\n\nd', '-# ❤️ 3', '-# Pixiv • <t:100:D> • [Link](https://x.com/u/status/1)']);
  assert.deepEqual(show({ platform: 'tumblr', handle: undefined, markdown: '**x**', tags: ['a b'], stats: {} }).slice(0, 3), ['**[A](https://x.com/u)** 🔁', '**x**', '-# #a b']);
});

test('a quoted post is a section of its own, with its picture and media', () => {
  const [card] = containers([post({ quote: { url: 'https://x.com/q/status/2', author: 'Q', handle: '@q', authorUrl: 'https://x.com/q', avatar: 'https://q/a', text: 'one\ntwo', media: ['https://q/1'] } })]);
  assert.deepEqual(card.components.map(c => c.type), [9, 12, 14, 9, 12, 10, 10]);
  assert.equal(card.components[3].components[0].content, '>>> [Quote](https://x.com/q/status/2) from **Q** (**[@q](https://x.com/q)**)\n\none\ntwo');
  assert.equal(card.components[3].accessory.media.url, 'https://q/a');
  const nameless = containers([post({ quote: { handle: '@q', authorUrl: 'https://x.com/q', media: [] } })]);
  assert.ok(texts(nameless).includes('>>> Quote from **[@q](https://x.com/q)**'));
});

test('formatted text: literal characters, safe links, and no marker left open when cut', () => {
  assert.equal(htmlToMarkdown('<p>a_b [x](y) &lt;@1&gt;</p><a href="javascript:x">c</a>').text, 'a\\_b \\[x\\](y) \\<@1\\>\n\nc');
  assert.equal(htmlToMarkdown('<h1><b>T</b></h1><ul><li>one</li><li>two</li></ul>').text, '**T**\n\n• one\n• two');
  assert.equal(htmlToMarkdown('it&rsquo;s &ldquo;caf&eacute;&rdquo; &Ccedil;&ouml;p &hellip; &bogus; &constructor;').text, 'it’s “café” Çöp … &bogus; &constructor;');
  assert.equal(htmlToMarkdown('<b><a href="https://a.b/c_d">https://a.b/c...</a></b> <a href="https://a.b/">a.b</a>').text, '**https://a.b/c_d** [a.b](https://a.b/)', 'a link named by an address is shown as its real address');
  const markdown = Array(300).fill('**bold words** [link](https://a.b/c)').join('\n');
  const body = texts(containers([post({ platform: 'tumblr', markdown })]))[1];
  assert.ok(body.length <= 3000 && body.endsWith('(https://a.b/c)\n…'), body.slice(-40));
});

test('adult media is covered unless the channel is age-restricted', () => {
  const item = (over, hide) => cardMessage([post(over)], hide).components[0].toJSON().components.find(c => c.type === 12).items[0].spoiler;
  assert.deepEqual([item({ sensitive: true }), item({ sensitive: true }, false), item({})], [true, false, false]);
});

test('post text cannot inject formatting, mentions or disguised links; plain links survive', () => {
  const text = texts(containers([post({ text: '# *b* [x](https://evil) <@1>\nhttps://a.b/c_d_e' })]))[1];
  assert.equal(text, '\\# \\*b\\* \\[x\\](https://evil) \\<@1\\>\nhttps://a.b/c_d_e');
  assert.deepEqual(cardMessage([post()]).allowedMentions, { parse: [] });
});

test('icons are uploaded once to the bot itself, and cards work without them', async () => {
  const store = [{ id: '1', name: 'card_x' }], posted = [];
  const rest = { get: async () => ({ items: store }), post: async (_route, { body }) => { posted.push(body); const e = { id: '9', name: body.name }; store.push(e); return e; } };
  await loadCardIcons({ application: { id: '5' }, rest });
  assert.equal(icon('x'), '<:card_x:1>');
  assert.equal(icon('like'), '<:card_like:9>');
  assert.equal(containers([post({ avatar: undefined })])[0].components[0].type, 10, 'no picture when the profile picture is unknown');
  assert.ok(posted.length > 10 && posted.every(body => body.image.startsWith('data:image/png;base64,') && body.image.length < 340000));
  const before = posted.length;
  await loadCardIcons({ application: { id: '5' }, rest });
  assert.equal(posted.length, before);
  const warn = console.warn; console.warn = () => {};
  try { await loadCardIcons({ application: { id: '5' }, rest: { get: async () => { throw new Error('403'); } } }); }
  finally { console.warn = warn; }
  assert.equal(icon('like'), '❤️');
});

test('three very long posts stay within the message limits', () => {
  const long = post({ text: 'x*'.repeat(9000), quote: { author: 'Q', handle: '@q', text: 'y_'.repeat(9000), media: [] }, media: Array(14).fill('https://i/i.jpg') });
  const cards = containers([long, long, long]);
  assert.ok(texts(cards).join('').length <= 4000);
  assert.ok(cards.every(c => c.components.find(x => x.type === 12).items.length === 10));
});

test('the library sends the card unchanged with the components flag', () => {
  const channel = { client: { options: {} } };
  const { body } = MessagePayload.create(channel, cardMessage([post()])).resolveBody();
  assert.equal(body.flags, 32768 + 4096);
  assert.equal(body.components[0].type, 17);
  assert.equal(body.content, undefined);
  assert.equal(isCardMessage({ flags: { bitfield: 32768 } }), true);
  assert.equal(isCardMessage({ flags: { bitfield: 4 } }), false);
});

const source = (content, sent, fail) => ({ guildId: '123456789012345678', channelId: '123456789012345679', author: { bot: false }, content, embeds: [{}],
  channel: { nsfw: false, send: async () => { throw new Error('must be a reply'); } },
  reply: async payload => { if (fail?.(payload)) throw new Error('Invalid Form Body'); sent.push(payload); return { id: String(sent.length), payload }; },
  suppressEmbeds: async () => {} });
const prisma = { serverSettings: { findFirst: async () => ({ settings: { reactToBots: true, mediaHelper: { enabled: true } } }) } };
const fetchFake = async link => link.platform === 'x' ? post() : null;

test('cards and leftover links are two messages; both get reactions', async () => {
  const sent = [], reacted = [];
  const run = (content, extra = {}) => handleAutomaticMedia(source(content, sent, extra.fail), prisma,
    { fetchPost: fetchFake, onConvertedReply: async reply => { reacted.push(reply.id); } });
  await run('https://x.com/u/status/1');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].content, undefined);
  assert.deepEqual([sent[0].allowedMentions, sent[0].failIfNotExists], [{ parse: [], repliedUser: false }, false], 'a reply without a ping, sent even if the original is gone');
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
