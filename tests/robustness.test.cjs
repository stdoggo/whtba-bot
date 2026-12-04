const assert = require('node:assert/strict');
const { test } = require('node:test');
require('ts-node/register/transpile-only');
process.env.DISCORD_GUILD_ID = '123456789012345678';

const guildId = '123456789012345678';
const channelId = '223456789012345678';
const selfId = '323456789012345678';
const humanId = '423456789012345678';

// Node 22 exits on an unhandled rejection; these tests fail if one escapes.
const unhandled = [];
process.on('unhandledRejection', error => unhandled.push(error));
const settle = () => new Promise(resolve => setTimeout(resolve, 50));
const quietly = async fn => {
  const error = console.error, warn = console.warn;
  console.error = () => {}; console.warn = () => {};
  try { return await fn(); } finally { console.error = error; console.warn = warn; }
};
const stub = (relative, exports) => {
  const file = require.resolve(relative);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};

// processMessage with mocked settings and database helpers.
let channelSettings = { allowEmbedReactions: 0, isTextForbidden: false };
let registerResult = () => Promise.resolve();
let createUserCalls = 0;
stub('../src/utils', {
  isValidEnvironment: async () => ({}),
  processInitialReactions: async message => { message.reactionCalls = (message.reactionCalls ?? 0) + 1; },
  numberExtractRegex: /(\d+)(?!.*\d)/g,
});
stub('../src/queries/get-server-settings', { getServerSettings: async () => ({ settings: { allowEmbedReactions: 0 } }) });
stub('../src/queries/get-channel-settings', { getChannelSettings: async () => ({ settings: channelSettings }) });
stub('../src/queries/get-user-local', { getUserLocal: async () => null });
stub('../src/queries/create-user', { createUser: async () => { createUserCalls++; } });
const realRegister = require('../src/queries/register-message');
let reactionWrites = [];
stub('../src/queries/register-message', {
  ...realRegister,
  registerMessage: (...args) => registerResult(...args),
  likeAdd: (...args) => { reactionWrites.push('like'); return registerResult(...args); },
  dislikeAdd: (...args) => registerResult(...args),
  likeRemove: (...args) => registerResult(...args),
  dislikeRemove: (...args) => registerResult(...args),
});
const { processMessage } = require('../src/handlers/message');
const client = { user: { id: selfId } };
const message = (overrides = {}) => ({
  id: '523456789012345678', guild: { id: guildId, name: 'S' }, channel: { id: channelId, name: 'c' },
  author: { id: humanId, username: 'u', bot: false }, embeds: [], content: 'merhaba',
  attachments: { first: () => undefined, forEach: () => {} },
  delete: async () => {},
  fetch: async () => { throw new Error('fetch should not be needed'); },
  ...overrides,
});

test('a failed delete in a media-only channel does not crash the bot', async () => {
  channelSettings = { allowEmbedReactions: 0, isTextForbidden: true };
  const outcome = await quietly(() => processMessage(client, message({ delete: async () => { throw new Error('Missing Permissions'); } }), {}));
  await settle();
  assert.equal(outcome, 'deleted');
  assert.deepEqual(unhandled, []);
  channelSettings = { allowEmbedReactions: 0, isTextForbidden: false };
});

test('a failed reaction-count write does not crash the bot', async () => {
  channelSettings = { allowEmbedReactions: 0, isTextForbidden: false };
  registerResult = () => Promise.reject(new Error('database is locked'));
  const withImage = message({ attachments: { first: () => ({ url: 'x' }), forEach: fn => fn({ url: 'x', name: 'x.png', contentType: 'image/png' }) } });
  await quietly(async () => { await processMessage(client, withImage, {}); await settle(); });
  assert.deepEqual(unhandled, []);
  registerResult = () => Promise.resolve();
});

test('messages no longer rewrite the unused LocalUser record', async () => {
  channelSettings = { allowEmbedReactions: 0, isTextForbidden: false };
  registerResult = () => Promise.resolve();
  createUserCalls = 0;
  await processMessage(client, message(), {});
  await processMessage(client, message({ author: { id: '623456789012345678', username: 'v', bot: false } }), {});
  assert.equal(createUserCalls, 0);
});

test('embed reactions wait for the preview from the gateway instead of sleeping and re-fetching', async () => {
  channelSettings = { allowEmbedReactions: 2, isTextForbidden: false };
  const linked = message({ content: 'bak https://example.com/video' });
  setTimeout(() => { linked.embeds = [{ data: { video: {} } }]; }, 300); // discord.js updates the cached message
  const started = Date.now();
  await processMessage(client, linked, {});
  assert.ok(Date.now() - started < 1500, 'returns soon after the preview arrives');
  assert.equal(linked.reactionCalls, 1);
  channelSettings = { allowEmbedReactions: 0, isTextForbidden: false };
});

test('reaction writes are caught and a duplicate-insert race is retried', async () => {
  const { processReaction } = require('../src/handlers/reactions');
  let calls = 0;
  registerResult = () => (++calls === 1 ? Promise.reject(Object.assign(new Error('Unique constraint'), { code: 'P2002' })) : Promise.resolve());
  const { Collection } = require('discord.js');
  const reactions = new Collection([['👍', { count: 2 }]]);
  const reacted = {
    ...message(), partial: false, reactions: { cache: reactions },
    guild: { id: guildId, name: 'S' }, channel: { id: channelId, name: 'c' },
  };
  const getSettings = require('../src/queries/get-server-settings');
  getSettings.getServerSettings = async () => ({ settings: { likeReaction: '👍', dislikeReaction: '👎' } });
  reactionWrites = [];
  await processReaction({ user: { id: selfId } }, { message: reacted, partial: false, emoji: { name: '👍' } }, true, { bot: false }, {});
  await settle();
  assert.equal(calls, 2, 'retried once after the duplicate-insert error');
  registerResult = () => Promise.reject(new Error('database is locked'));
  await quietly(async () => {
    await processReaction({ user: { id: selfId } }, { message: reacted, partial: false, emoji: { name: '👍' } }, true, { bot: false }, {});
    await settle();
  });
  assert.deepEqual(unhandled, []);
  registerResult = () => Promise.resolve();
});
