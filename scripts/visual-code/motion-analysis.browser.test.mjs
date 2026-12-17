import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { motionInput } from './motion-fixtures.mjs';
import {
  RENDERER_VERSION,
  validateInput,
  validateResult,
} from './protocol.mjs';

// Judges rendered compositions, so it needs a host Chromium and the pinned
// Remotion install. See README.md for the command. The container acceptance
// repeats the main cases inside the real runsc image.
const browser = process.env.VISUAL_CODE_EVIDENCE_BROWSER;
const here = dirname(fileURLToPath(import.meta.url));

async function preview(request) {
  const { renderVisualComposition } = await import('./render.mjs');
  const input = validateInput(request);
  const root = await mkdtemp(join(tmpdir(), 'visual-motion-'));
  try {
    const rendered = await renderVisualComposition(input, {
      root,
      runtimeModules: resolve(here, 'node_modules'),
      browserExecutable: browser,
      log: () => {},
    });
    const { media, motion } = validateResult(
      { rendererVersion: RENDERER_VERSION, ...rendered, diagnostics: [] },
      input,
    );
    return { frames: media.map((still) => still.frame), motion };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

// Each span is `[startFrame, endFrame]` of a 300 frame piece, give or take one
// sampling step and the tail of a spring.
const TOLERANCE = 12;
for (const [name, spans, cuts] of [
  ['frozen', [[20, 299]], []],
  ['frozenMiddle', [[54, 210]], []],
  ['endHold', [[208, 299]], []],
  ['grainOverFrozen', [[20, 299]], []],
  ['loopBehindFrozen', [[20, 299]], []],
  ['hardCut', [], [150]],
  ['slowPush', [], []],
  ['grainOverPush', [], []],
  ['typing', [], []],
  ['fastLoop', [], []],
  [
    'slideshow',
    [
      [0, 59],
      [60, 119],
      [120, 179],
      [180, 239],
      [240, 299],
    ],
    [60, 120, 180, 240],
  ],
])
  test(`rendered ${name} is measured as ${spans.length} still spans and ${cuts.length} cuts`, {
    skip: !browser,
    timeout: 240_000,
  }, async () => {
    const { frames, motion } = await preview(motionInput(name));
    assert.deepEqual(motion.cuts, cuts);
    assert.equal(
      motion.stillSpans.length,
      spans.length,
      JSON.stringify(motion.stillSpans),
    );
    spans.forEach(([start, end], index) => {
      const { startFrame, endFrame } = motion.stillSpans[index];
      assert.ok(
        Math.abs(startFrame - start) <= TOLERANCE &&
          Math.abs(endFrame - end) <= TOLERANCE,
        JSON.stringify(motion.stillSpans),
      );
    });
    assert.equal(frames.length, 8);
    if (cuts.length === 1)
      assert.ok(frames.includes(cuts[0] - 1) && frames.includes(cuts[0]));
  });

test('a still-only request shows its frames without judging movement', {
  skip: !browser,
  timeout: 240_000,
}, async () => {
  const { frames, motion } = await preview({
    ...motionInput('frozen'),
    outputs: [{ format: 'png', frame: 0 }],
  });
  assert.equal(frames.length, 8);
  assert.deepEqual(motion, { stillSpans: [], cuts: [] });
});
