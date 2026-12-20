import assert from 'node:assert/strict';
import { createAppLock, createAppLockPrompt } from '../appLockCore.ts';

let saved: string | null = null;
let level = 0;
let accepts = false;
const prompts: string[] = [];
const lock = createAppLock({
  read: async () => saved,
  write: async (value) => { saved = value; },
  remove: async () => { saved = null; },
  enrolledLevel: async () => level,
  authenticate: async (reason) => { prompts.push(reason); return accepts; },
});

assert.equal(await lock.enabled(), false);
assert.equal(await lock.change(true), 'not_configured');
assert.deepEqual(prompts, [], 'no prompt without a configured device lock');
assert.equal(await lock.enabled(), false);

level = 1; // phone PIN or pattern, without biometrics
assert.equal(await lock.change(true), 'cancelled');
assert.equal(await lock.enabled(), false, 'cancelled setup cannot enable the lock');
accepts = true;
assert.equal(await lock.change(true), 'changed');
assert.equal(await lock.enabled(), true);
assert.equal(await lock.unlock(), true);

accepts = false;
assert.equal(await lock.change(false), 'cancelled');
assert.equal(await lock.enabled(), true, 'cancelled removal keeps the app protected');
assert.equal(await lock.unlock(), false);
accepts = true;
assert.equal(await lock.change(false), 'changed');
assert.equal(await lock.enabled(), false);
saved = 'unexpected';
await assert.rejects(lock.enabled(), /Invalid app lock setting/, 'an unreadable preference must not silently turn the lock off');
assert.deepEqual(prompts, ['enable', 'enable', 'unlock', 'disable', 'unlock', 'disable']);

let promptAnswer: string | null = null;
const onboarding = createAppLockPrompt({
  read: async () => promptAnswer,
  write: async (value) => { promptAnswer = value; },
});
assert.equal(await onboarding.pending(), false);
assert.equal(await onboarding.start(), true, 'first setup offers app lock');
assert.equal(await onboarding.pending(), true, 'interrupted setup keeps the prompt pending');
assert.equal(await onboarding.start(), false, 'a second account cannot restart the prompt');
await onboarding.finish();
assert.equal(await onboarding.pending(), false);
assert.equal(await onboarding.start(), false, 'Not now is remembered across account changes');
console.log('app lock tests passed');
