const assert = require('node:assert/strict');
const { test } = require('node:test');
require('ts-node/register/transpile-only');
process.env.DISCORD_GUILD_ID = '123456789012345678';

// Global (/g) regexes keep lastIndex between .test() calls, so the same input
// alternated true/false. These helpers must give the same answer every time.
test('link detection is stable across consecutive messages', () => {
  const { containsUrl } = require('../src/handlers/message');
  const results = [1, 2, 3, 4].map(() => containsUrl('bak https://example.com/a'));
  assert.deepEqual(results, [true, true, true, true]);
  assert.equal(containsUrl('sadece yazı'), false);
});

test('unicode emoji detection is stable across consecutive calls', () => {
  const { isUnicodeEmoji } = require('../src/utils');
  assert.deepEqual([1, 2, 3].map(() => isUnicodeEmoji('👍')), [true, true, true]);
  assert.equal(isUnicodeEmoji('<:custom:123456789012345678>'), false);
});

test('setup warning is sent at most once per channel per hour', () => {
  const { shouldWarnChannel } = require('../src/handlers/message');
  const t = 1_000_000;
  assert.equal(shouldWarnChannel('c1', t), true);
  assert.equal(shouldWarnChannel('c1', t + 1000), false);
  assert.equal(shouldWarnChannel('c2', t + 1000), true, 'other channels still get one warning');
  assert.equal(shouldWarnChannel('c1', t + 3600_001), true, 'again after an hour');
});
