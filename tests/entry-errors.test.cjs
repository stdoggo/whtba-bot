const assert = require('node:assert/strict');
const { test } = require('node:test');
require('ts-node/register/transpile-only');

const guild = '123456789012345678';
process.env.DISCORD_GUILD_ID = guild;

// Node 22 exits on an unhandled rejection; a failing handler must never cause one.
const unhandled = [];
process.on('unhandledRejection', error => unhandled.push(error));
const settle = () => new Promise(resolve => setTimeout(resolve, 50));

let processMessageOutcome;
let previewReply;
const stubs = {
  './handlers/command': { processCommand: async () => { throw new Error('Unknown interaction'); } },
  './handlers/reactions': { processReaction: async () => { throw new Error('Unknown Message'); } },
  './handlers/load': { processLoad: async () => {} },
  './handlers/message': {
    processMessage: async () => processMessageOutcome,
    getMessageParams: () => ({}),
  },
  './media/automatic': {
    handleAutomaticMedia: async (_message, _prisma, _links, _onFixed, options) => {
      options?.onPreviewReply?.(previewReply);
      return true;
    },
  },
};
for (const [relative, exports] of Object.entries(stubs)) {
  const file = require.resolve('../src/' + relative.slice(2));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}
const { Client, Events } = require('discord.js');
Client.prototype.login = async () => {};
const { discordClient, prismaClient } = require('../src/entry');

test('failing command and reaction handlers are logged instead of crashing the bot', async () => {
  const logged = [];
  const error = console.error;
  console.error = (...args) => logged.push(args.join(' '));
  try {
    discordClient.emit(Events.InteractionCreate, { guildId: guild, isChatInputCommand: () => true });
    discordClient.emit(Events.MessageReactionAdd, { message: { guildId: guild } }, {});
    discordClient.emit(Events.MessageReactionRemove, { message: { guildId: guild } }, {});
    await settle();
  } finally { console.error = error; }
  assert.deepEqual(unhandled, []);
  assert.equal(logged.length, 3);
});

test('a message link preview is removed when its message is deleted as text-only', async () => {
  const link = 'https://discord.com/channels/' + guild + '/223456789012345678/323456789012345678';
  const send = async outcome => {
    let deleted = false;
    previewReply = { delete: async () => { deleted = true; } };
    processMessageOutcome = outcome;
    discordClient.emit(Events.MessageCreate, { guildId: guild, author: { id: '1', bot: false }, content: link });
    await settle();
    return deleted;
  };
  assert.equal(await send('deleted'), true);
  assert.equal(await send(undefined), false, 'kept messages keep their preview');
});

test.after(async () => {
  await discordClient.destroy();
  await prismaClient.$disconnect();
});
