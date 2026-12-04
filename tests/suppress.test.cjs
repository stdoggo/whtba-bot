const assert = require('node:assert/strict');
const { test } = require('node:test');
require('ts-node/register/transpile-only');
const { DiscordAPIError } = require('discord.js');
const { suppressOriginalEmbeds, resuppressLatePreview } = require('../src/media/suppress');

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

// Discord stores the message as suppressed, but a preview that is generated after the
// suppress request still reaches clients in a later update and stays on screen. The
// bot sees that update too; suppressing again sends clients an update without it.
test('a preview that arrives after suppression is suppressed again', async () => {
  const message = { id: '2000', calls: 0, suppressEmbeds: async () => { message.calls++; } };
  assert.equal(await suppressOriginalEmbeds(message), true);
  const late = { id: '2000', flags: { has: () => true }, embeds: [{}], suppressEmbeds: message.suppressEmbeds };
  const { result } = await quiet(() => resuppressLatePreview(late));
  assert.equal(result, true);
  assert.equal(message.calls, 2);
  // The bot's own suppression comes back as an update without previews: nothing to do.
  assert.equal(await resuppressLatePreview({ ...late, embeds: [] }), false);
  assert.equal(message.calls, 2);
});

test('only converted messages are re-suppressed, a few times, for a short while', async () => {
  const other = { id: '3000', flags: { has: () => true }, embeds: [{}], calls: 0, suppressEmbeds: async () => { other.calls++; } };
  assert.equal(await resuppressLatePreview(other), false, 'not converted by the bot');
  assert.equal(other.calls, 0);

  await suppressOriginalEmbeds(other);
  await quiet(async () => {
    for (let i = 0; i < 5; i++) await resuppressLatePreview(other);
  });
  assert.equal(other.calls, 1 + 2, 'at most two extra requests');

  const old = { id: '4000', flags: { has: () => true }, embeds: [{}], calls: 0, suppressEmbeds: async () => { old.calls++; } };
  await suppressOriginalEmbeds(old);
  assert.equal(await resuppressLatePreview(old, Date.now() + 10 * 60 * 1000), false, 'window expired');
  assert.equal(old.calls, 1);
});
