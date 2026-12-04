const assert = require('node:assert/strict');
const { test } = require('node:test');
require('ts-node/register/transpile-only');
const { DiscordAPIError } = require('discord.js');
const { suppressOriginalEmbeds } = require('../src/media/suppress');

const fakeMessage = (failures = []) => {
  const message = { id: '1000', calls: 0, suppressEmbeds: async () => {
    const failure = failures[message.calls++];
    if (failure) throw failure;
    return message;
  } };
  return message;
};
const apiError = code => new DiscordAPIError({ code, message: 'error ' + code }, code, code === 50013 ? 403 : 500, 'PATCH', '/x', {});
const quiet = async fn => {
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try { return { result: await fn(), warnings }; } finally { console.warn = warn; }
};

test('suppresses once when Discord accepts the request', async () => {
  const message = fakeMessage();
  assert.equal(await suppressOriginalEmbeds(message), true);
  assert.equal(message.calls, 1);
});

test('transient errors are retried', async () => {
  const message = fakeMessage([new Error('ECONNRESET')]);
  assert.equal(await suppressOriginalEmbeds(message), true);
  assert.equal(message.calls, 2);
});

test('missing permission is not retried and is logged clearly', async () => {
  const message = fakeMessage([apiError(50013)]);
  const { result, warnings } = await quiet(() => suppressOriginalEmbeds(message));
  assert.equal(result, false);
  assert.equal(message.calls, 1);
  assert.match(warnings[0], /Manage Messages/);
});
