const assert = require('node:assert/strict');
const { test } = require('node:test');
require('ts-node/register/transpile-only');

test('event routing processes only the configured private server, without logging in on import', async () => {
  const guild = '123456789012345678';
  process.env.DISCORD_GUILD_ID = guild;
  const calls = [];
  for (const [module, name] of [['message', 'processMessage'], ['command', 'processCommand'], ['reactions', 'processReaction'], ['load', 'processLoad']]) {
    const filename = require.resolve(`../src/handlers/${module}`);
    require.cache[filename] = { id: filename, filename, loaded: true, exports: {
      [name]: async (...args) => { calls.push({ name, args }); }
    } };
  }
  const banChecks = [];
  const banned = require.resolve('../src/handlers/banned-reactions');
  require.cache[banned] = { id: banned, filename: banned, loaded: true, exports: {
    removeBannedReaction: async reaction => { banChecks.push(reaction.message.guildId); return false; },
  } };
  const { Client, Events } = require('discord.js');
  const originalLogin = Client.prototype.login;
  let logins = 0;
  Client.prototype.login = async () => { logins++; };
  const { discordClient, prismaClient } = require('../src/entry');
  try {
    for (const id of [null, '123456789012345679', guild]) {
      discordClient.emit(Events.MessageCreate, { guildId: id });
      discordClient.emit(Events.InteractionCreate, { guildId: id, isChatInputCommand: () => true });
      discordClient.emit(Events.MessageReactionAdd, { message: { guildId: id } }, {});
      discordClient.emit(Events.MessageReactionRemove, { message: { guildId: id } }, {});
    }
    await new Promise(resolve => setImmediate(resolve)); // reactions first check /ban-reaction
    assert.equal(logins, 0);
    assert.deepEqual(banChecks, [guild], 'banned reactions are checked only in the private server');
    assert.deepEqual(calls.map(call => call.name), ['processMessage', 'processCommand', 'processReaction', 'processReaction']);
    // One reaction was added and one removed; the add waits for the ban check.
    assert.deepEqual(calls.slice(2).map(call => call.args[2]).sort(), [false, true]);
  } finally {
    Client.prototype.login = originalLogin;
    await discordClient.destroy();
    await prismaClient.$disconnect();
  }
});
