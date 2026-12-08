import assert from 'node:assert/strict';
import { buildLabel } from '../buildInfo.ts';

assert.equal(buildLabel('v1.3.9', 'abc1234def'), 'Version v1.3.9', 'a release tag wins over the commit');
assert.equal(buildLabel('1.4.0', null), 'Version v1.4.0', 'a bare number tag gets a v');
assert.equal(buildLabel('release-7', null), 'Version release-7', 'other tag shapes are shown as they are');
assert.equal(buildLabel('', '9233111aabbccdd'), 'Build 9233111', 'a branch build shows the short commit');
assert.equal(buildLabel(undefined, undefined), 'Development build', 'a local build says so');
assert.equal(buildLabel('  ', 'not-a-sha'), 'Development build', 'blank tag and a non-commit value are ignored');
console.log('✓ build label: release tag, branch commit, or development build');
