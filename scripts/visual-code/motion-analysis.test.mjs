import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import {
  analyzeMotion,
  decodePng,
  fitPreview,
  measureFrame,
  refinementFrames,
  sampleFrames,
  sampleScale,
} from './motion-analysis.mjs';

// Browser-free cases. The thresholds themselves are proven on rendered
// compositions in motion-analysis.browser.test.mjs.
const WIDTH = 160;
const HEIGHT = 90;
const FPS = 30;

function chunk(type, data) {
  const bytes = Buffer.alloc(data.length + 12);
  bytes.writeUInt32BE(data.length);
  bytes.write(type, 4, 'latin1');
  data.copy(bytes, 8);
  return bytes;
}

function encodePng({ width, height, channels, rows }) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, channels === 4 ? 6 : 2], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A flat background with rectangles, each `[x, y, width, height, gray]`. */
function picture(background, rectangles) {
  const rows = Buffer.alloc((WIDTH * 3 + 1) * HEIGHT);
  for (let y = 0; y < HEIGHT; y += 1)
    for (let x = 0; x < WIDTH; x += 1) {
      const gray = rectangles.reduce(
        (value, [left, top, width, height, fill]) =>
          x >= left && x < left + width && y >= top && y < top + height
            ? fill
            : value,
        background,
      );
      rows.fill(
        gray,
        y * (WIDTH * 3 + 1) + 1 + x * 3,
        y * (WIDTH * 3 + 1) + 4 + x * 3,
      );
    }
  return encodePng({ width: WIDTH, height: HEIGHT, channels: 3, rows });
}

/** Samples a drawn piece exactly as the renderer does: two passes. */
function analyze(durationFrames, draw) {
  const measure = (frame) => measureFrame(frame, draw(frame));
  const samples = sampleFrames(durationFrames).map(measure);
  samples.push(...refinementFrames(samples, FPS).map(measure));
  samples.sort((left, right) => left.frame - right.frame);
  return analyzeMotion(samples, { durationFrames, fps: FPS });
}

const box = (x) => [x, 30, 24, 24, 220];

test('every PNG row filter decodes to the same pixels', () => {
  const width = 5;
  const channels = 4;
  const stride = width * channels;
  const height = 5;
  const pixels = Buffer.from(
    Array.from({ length: stride * height }, (_, index) => (index * 37) % 256),
  );
  const rows = Buffer.alloc((stride + 1) * height);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const [pa, pb, pc] = [a, b, c].map((value) => Math.abs(p - value));
    if (pa <= pb && pa <= pc) return a;
    return pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y += 1) {
    rows[y * (stride + 1)] = y;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? pixels[y * stride + x - channels] : 0;
      const b = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const c =
        y > 0 && x >= channels ? pixels[(y - 1) * stride + x - channels] : 0;
      const predicted = [0, a, b, Math.floor((a + b) / 2), paeth(a, b, c)][y];
      rows[y * (stride + 1) + 1 + x] = pixels[y * stride + x] - predicted;
    }
  }
  const decoded = decodePng(encodePng({ width, height, channels, rows }));
  assert.deepEqual(
    { ...decoded, pixels: decoded.pixels.toString('hex') },
    { width, height, channels, pixels: pixels.toString('hex') },
  );
});

test('an image the decoder does not know is refused, not misread', () => {
  const png = picture(0, []);
  png[25] = 3;
  assert.throws(() => decodePng(png), /motion_frame_unreadable/);
});

test('samples are bounded, ordered and always hold the first and last frame', () => {
  for (const duration of [1, 2, 3, 30, 112, 113, 225, 300, 899, 900]) {
    const frames = sampleFrames(duration);
    assert.equal(frames[0], 0);
    assert.equal(frames.at(-1), duration - 1);
    assert.ok(frames.length <= 113, `${duration}: ${frames.length}`);
    assert.ok(
      frames.every((frame, index) => index === 0 || frame > frames[index - 1]),
    );
  }
  assert.equal(sampleScale({ width: 1080, height: 1920 }) * 1920, 320);
  assert.equal(sampleScale({ width: 256, height: 256 }), 1);
});

test('a loop is never mistaken for a stop, whatever its period', () => {
  for (const duration of [300, 900])
    for (const period of [2, 3, 6, 9, 10, 27]) {
      const { stillSpans } = analyze(duration, (frame) =>
        picture(20, [box(frame % period < period / 2 ? 40 : 80)]),
      ).motion;
      const longest = Math.max(
        0,
        ...stillSpans.map((span) => span.endFrame - span.startFrame),
      );
      assert.ok(
        longest < 2 * FPS,
        `period ${period} in ${duration} frames looks still for ${longest}`,
      );
    }
});

test('a piece that stops in the middle reports where', () => {
  const { motion, frames } = analyze(300, (frame) =>
    picture(20, [box(frame < 60 ? frame : frame < 210 ? 60 : frame - 150)]),
  );
  assert.equal(motion.stillSpans.length, 1);
  const [span] = motion.stillSpans;
  assert.ok(Math.abs(span.startFrame - 60) <= 4, JSON.stringify(span));
  assert.ok(Math.abs(span.endFrame - 210) <= 4, JSON.stringify(span));
  assert.deepEqual(motion.cuts, []);
  assert.equal(frames.length, 8);
  assert.deepEqual([frames[0], frames.at(-1)], [0, 299]);
});

test('drift too slow to see between two samples still adds up to movement', () => {
  const { motion } = analyze(300, (frame) =>
    picture(20, [box(20 + Math.floor(frame / 10))]),
  );
  assert.deepEqual(motion.stillSpans, []);
});

test('a hard cut is placed on its exact frame and shown from both sides', () => {
  for (const cut of [100, 151, 152]) {
    const { motion, frames } = analyze(300, (frame) =>
      frame < cut
        ? picture(20, [box(Math.floor(frame / 4))])
        : picture(230, [[120 - Math.floor(frame / 4), 50, 24, 24, 20]]),
    );
    assert.deepEqual(motion.cuts, [cut]);
    assert.ok(frames.includes(cut - 1) && frames.includes(cut));
    assert.deepEqual([frames[0], frames.at(-1)], [0, 299]);
    assert.equal(frames.length, 8);
  }
});

test('without samples the frames are spread evenly and nothing is claimed', () => {
  const settings = { durationFrames: 900, fps: FPS };
  assert.deepEqual(analyzeMotion([], settings), {
    frames: [0, 128, 257, 385, 514, 642, 771, 899],
    motion: { stillSpans: [], cuts: [] },
  });
  for (const durationFrames of [1, 2, 5, 8])
    assert.deepEqual(
      analyzeMotion([], { durationFrames, fps: FPS }).frames,
      Array.from({ length: durationFrames }, (_, index) => index),
    );
});

test('a preview too large for one result gives up the least useful frames', () => {
  const still = (frame) => ({ frame, bytes: 'x'.repeat(10) });
  const media = [0, 40, 99, 100, 150, 200, 250, 299].map(still);
  const kept = (limit) =>
    fitPreview(media, [100], limit).map(({ frame }) => frame);
  assert.deepEqual(kept(80), [0, 40, 99, 100, 150, 200, 250, 299]);
  const four = kept(40);
  assert.deepEqual(four, [0, 99, 100, 299]);
  assert.deepEqual(kept(1), [0, 299]);
});
