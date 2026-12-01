const assert = require('node:assert/strict');
const { test } = require('node:test');
require('ts-node/register/transpile-only');
const { DiscordAPIError, MessageFlags, MessageFlagsBitField } = require('discord.js');
const { suppressOriginalEmbeds, recheckSuppression, isWatchedForSuppression } = require('../src/media/suppress');

let nextId = 1000;
const fakeMessage = (behaviour = []) => {
  const message = {
    id: String(nextId++), partial: false, embeds: [], calls: 0,
    flags: new MessageFlagsBitField(0),
    suppressEmbeds: async () => {
      const next = behaviour[message.calls++];
      if (next) throw next;
      message.flags = new MessageFlagsBitField(MessageFlags.SuppressEmbeds);
      return message;
    },
  };
  return message;
};
const apiError = code => new DiscordAPIError({ code, message: 'error ' + code }, code, code === 50013 ? 403 : 500, 'PATCH', '/x', {});

test('suppresses and watches the message for a late preview', async () => {
  const message = fakeMessage();
  assert.equal(await suppressOriginalEmbeds(message, 0), true);
  assert.equal(message.calls, 1);
  assert.equal(isWatchedForSuppression(message.id), true);
});

test('transient errors are retried; missing permission is not', async () => {
  const flaky = fakeMessage([new Error('ECONNRESET')]);
  assert.equal(await suppressOriginalEmbeds(flaky, 0), true);
  assert.equal(flaky.calls, 2);

  const denied = fakeMessage([apiError(50013)]);
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    assert.equal(await suppressOriginalEmbeds(denied, 0), false);
  } finally { console.warn = warn; }
  assert.equal(denied.calls, 1);
  assert.match(warnings[0], /Manage Messages/);
  assert.equal(isWatchedForSuppression(denied.id), false);
});

test('a preview that appears later without the flag is suppressed again', async () => {
  const message = fakeMessage();
  await suppressOriginalEmbeds(message, 0);
  // Discord's later update: preview present, flag lost.
  const updated = { ...message, flags: new MessageFlagsBitField(0), embeds: [{ url: 'https://x.com/a' }] };
  const warn = console.warn; console.warn = () => {};
  try {
    assert.equal(await recheckSuppression(updated), true);
  } finally { console.warn = warn; }
  assert.equal(message.calls, 2);
  // Our own flag update, or an update without a preview, changes nothing.
  assert.equal(await recheckSuppression({ ...updated, flags: new MessageFlagsBitField(MessageFlags.SuppressEmbeds) }), false);
  assert.equal(await recheckSuppression({ ...updated, embeds: [] }), false);
});

test('re-suppression stops after a few attempts and after the watch window', async () => {
  const message = fakeMessage();
  await suppressOriginalEmbeds(message, 0);
  const updated = { ...message, flags: new MessageFlagsBitField(0), embeds: [{}] };
  const warn = console.warn; console.warn = () => {};
  try {
    for (let i = 0; i < 3; i++) assert.equal(await recheckSuppression(updated), true);
    assert.equal(await recheckSuppression(updated), false, 'no endless loop');
    const other = fakeMessage();
    await suppressOriginalEmbeds(other, 0);
    const later = Date.now() + 61000;
    assert.equal(await recheckSuppression({ ...other, embeds: [{}], flags: new MessageFlagsBitField(0) }, later), false);
    assert.equal(isWatchedForSuppression(other.id), false);
  } finally { console.warn = warn; }
});

test('unwatched messages are ignored', async () => {
  assert.equal(await recheckSuppression({ id: 'never', embeds: [{}], flags: new MessageFlagsBitField(0) }), false);
});
