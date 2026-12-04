// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(path, 'utf8');
const outputs = ['tokens/generated/tokens.css', 'tokens/generated/carbon-theme.css', 'tokens/generated/carbon-theme.json'];

test('Carbon modes are complete and the build is reproducible', () => {
  const before = outputs.map(read);
  execFileSync(process.execPath, ['scripts/tokens/build.mjs']);
  assert.deepEqual(outputs.map(read), before);

  const source = JSON.parse(read('tokens/source/carbon.tokens.json')).carbon;
  assert.deepEqual(Object.keys(source.light).sort(), Object.keys(source.dark).sort());
  const css = read(outputs[1]);
  const block = (selector) => css.split(`${selector} {`)[1].split('}')[0];
  for (const name of Object.keys(source.light)) {
    for (const selector of [':root', '.dark']) {
      assert.match(block(selector), new RegExp(`--${name}:`));
    }
  }
  // Callers append their own alpha (`hsl(var(--border) / 0.9)`), so every Carbon triplet is opaque.
  for (const [mode, vars] of Object.entries(JSON.parse(read(outputs[2])))) {
    for (const [name, value] of Object.entries(vars)) {
      assert.match(value, /^[\d.]+ [\d.]+% [\d.]+%$/, `${mode} --${name}: ${value}`);
    }
  }
  const height =(selector) => Number(block(selector).match(/--density-control: (\d+)px;/)[1]);
  assert.ok(height('[data-density="compact"]') < height(':root'));
});
