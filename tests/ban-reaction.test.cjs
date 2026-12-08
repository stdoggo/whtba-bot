const assert = require('node:assert/strict');
const { test } = require('node:test');
require('ts-node/register/transpile-only');
const { DiscordAPIError } = require('discord.js');
const banned = require('../src/settings/banned-reactions');
const { removeBannedReaction } = require('../src/handlers/banned-reactions');

const PEPE = '<:pepe:123456789012345678>';
const DANCE = '<a:dance:223456789012345678>';

test('emoji lists accept Unicode and custom emojis, with or without spaces', () => {
  assert.deepEqual(banned.parseEmojiList('🤡 🤮' + PEPE + ', ' + DANCE + ' ❤️ 🇹🇷 👍🏽 abc 🤡'), {
    emojis: ['🤡', '🤮', PEPE, DANCE, '❤️', '🇹🇷', '👍🏽'],
    invalid: ['abc'],
  });
  assert.deepEqual(banned.parseEmojiList('123456789012345678'), { emojis: ['123456789012345678'], invalid: [] });
  assert.deepEqual(banned.parseEmojiList('   '), { emojis: [], invalid: [] });
});

test('reactions match by custom emoji ID, and Unicode with or without the variation selector', () => {
  const settings = { bannedReactions: ['❤', '<:old_name:123456789012345678>'] };
  assert.equal(banned.isReactionBanned(settings, { id: null, name: '❤️' }), true);
  assert.equal(banned.isReactionBanned(settings, { id: '123456789012345678', name: 'renamed' }), true);
  assert.equal(banned.isReactionBanned(settings, { id: null, name: '👍' }), false);
  assert.equal(banned.isReactionBanned({}, { id: null, name: '❤️' }), false);
  assert.equal(banned.isReactionBanned(undefined, { id: null, name: '❤️' }), false);
});

test('adding and removing keeps one entry per emoji and a limit', () => {
  let list = banned.addBanned([], ['🤡', '❤️', PEPE]).list;
  const again = banned.addBanned(list, ['❤', '🤮']);
  assert.deepEqual(again.added, ['🤮']);
  list = again.list;
  assert.deepEqual(list, ['🤡', '❤️', PEPE, '🤮']);
  const removed = banned.removeBanned(list, ['❤', '123456789012345678', '👍']);
  assert.deepEqual(removed.removed, ['❤️', PEPE]);
  assert.deepEqual(removed.list, ['🤡', '🤮']);

  const many = Array.from({ length: 60 }, (_, i) => '<:e' + i + ':' + (100000000000000000n + BigInt(i)) + '>');
  const full = banned.addBanned([], many);
  assert.equal(full.list.length, banned.MAX_BANNED_REACTIONS);
  assert.equal(full.skipped.length, 60 - banned.MAX_BANNED_REACTIONS);
});

const fakeReaction = (emoji, userId) => {
  const reaction = { emoji, removed: [], message: { guildId: '1' },
    users: { remove: async id => { reaction.removed.push(id); } } };
  return reaction;
};
const prismaWith = settings => ({ serverSettings: { findFirst: async () => ({ settings }) } });

test('a banned reaction is removed from every member except the bot itself', async () => {
  const prisma = prismaWith({ bannedReactions: ['🤡'] });
  const clown = fakeReaction({ id: null, name: '🤡' });
  assert.equal(await removeBannedReaction(clown, { id: '42', bot: false }, '7', prisma), true);
  assert.deepEqual(clown.removed, ['42']);

  const fromBot = fakeReaction({ id: null, name: '🤡' });
  assert.equal(await removeBannedReaction(fromBot, { id: '7', bot: true }, '7', prisma), false);
  assert.deepEqual(fromBot.removed, []);

  const allowed = fakeReaction({ id: null, name: '👍' });
  assert.equal(await removeBannedReaction(allowed, { id: '42', bot: false }, '7', prisma), false);
  assert.deepEqual(allowed.removed, []);
});

test('a missing permission is logged clearly and never thrown', async () => {
  const reaction = fakeReaction({ id: null, name: '🤡' });
  reaction.users.remove = async () => {
    throw new DiscordAPIError({ code: 50013, message: 'Missing Permissions' }, 50013, 403, 'DELETE', '/x', {});
  };
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    assert.equal(await removeBannedReaction(reaction, { id: '42' }, '7', prismaWith({ bannedReactions: ['🤡'] })), true);
  } finally { console.warn = warn; }
  assert.match(warnings[0], /Manage Messages/);
});

test('/ban-reaction has add, remove, list and clear and is for Manage Server only', () => {
  process.env.DISCORD_GUILD_ID ??= '123456789012345678';
  const { Commands } = require('../src/constants');
  const command = Commands.find(c => c.name === 'ban-reaction');
  assert.ok(command);
  assert.notEqual(command.adminOnly, false);
  assert.deepEqual(command.options.map(o => o.name), ['add', 'remove', 'list', 'clear']);
});
