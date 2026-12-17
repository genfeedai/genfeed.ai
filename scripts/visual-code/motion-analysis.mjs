import { inflateSync } from 'node:zlib';
import {
  MAX_BYTES,
  MAX_MOTION_CUTS,
  MAX_PREVIEW_FRAMES,
  MAX_STILL_SPANS,
} from './protocol.mjs';

// Reads movement out of small renders of a composition: which stretches are
// still, where the picture cuts, and which full-size frames are worth showing to
// the inspector. Everything here is arithmetic on pixels; the thresholds were
// chosen from the rendered compositions in motion-fixtures.mjs.

/** Longest side of a sampled frame in pixels. */
const SAMPLE_SIZE = 320;
/** Frames in the first pass; the second adds frames in cuts and still spans. */
const MAX_SAMPLES = 112;
const CELL = 4;
const MAX_REFINED_CUTS = 4;
/** Longest still spans that get a closer look before they are reported. */
const MAX_CONFIRMED_SPANS = 3;
/** Extra frames after the start and the middle of a still span. Doubling steps
 * meet the other half of a loop of any period up to twice the last one. */
const CONFIRMING_STEPS = [1, 2, 4, 8, 16];
/** Cuts shown to the inspector as a before and after pair. */
const MAX_CUT_PAIRS = 2;
/** A cell changed when its averaged colour moved by more than this, of 255. */
const CELL_CHANGE = 7;
/** Detail must also change by this share of itself, so a soft glow passing
 * behind fixed type, which only shifts its contrast, is not movement. */
const DETAIL_CHANGE = 0.25;
/** Below this share of detailed cells a frame has no content to compare. */
const CONTENT_SHARE = 0.005;
/** Share of cells that may change while the picture still counts as still. */
const STILL_SHARE = 0.001;
/** Share of cells that one single frame step must change to count as a cut. */
const CUT_SHARE = 0.08;
/** How much more a cut changes than the steps around it. */
const CUT_CONTRAST = 3;
/** Frames on each side that a cut is compared with. */
const CUT_NEIGHBOURS = 4;
/** Shorter stillness is ordinary easing, not a hold worth reporting. */
const MIN_STILL_SECONDS = 1;
/** Encoded stills one preview may carry; the rest of the result needs little. */
const MAX_STILL_BYTES = MAX_BYTES - 1024 * 1024;

/** Decodes the 8-bit RGB or RGBA, non-interlaced PNG that Chromium writes. */
export function decodePng(bytes) {
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const channels = { 2: 3, 6: 4 }[bytes[25]];
  if (bytes[24] !== 8 || !channels || bytes[28] !== 0)
    throw new Error('motion_frame_unreadable');
  const parts = [];
  for (let offset = 8; offset < bytes.length; ) {
    const length = bytes.readUInt32BE(offset);
    if (bytes.toString('latin1', offset + 4, offset + 8) === 'IDAT')
      parts.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(parts), {
    maxOutputLength: (stride + 1) * height,
  });
  const pixels = Buffer.alloc(stride * height);
  for (let row = 0; row < height; row += 1) {
    const filter = raw[row * (stride + 1)];
    for (let column = 0; column < stride; column += 1) {
      const at = row * stride + column;
      const left = column >= channels ? pixels[at - channels] : 0;
      const up = row > 0 ? pixels[at - stride] : 0;
      const corner =
        row > 0 && column >= channels ? pixels[at - stride - channels] : 0;
      pixels[at] =
        raw[row * (stride + 1) + column + 1] +
        predictor(filter, left, up, corner);
    }
  }
  return { width, height, channels, pixels };
}

function predictor(filter, left, up, corner) {
  if (filter === 1) return left;
  if (filter === 2) return up;
  if (filter === 3) return (left + up) >> 1;
  if (filter !== 4) return 0;
  const toLeft = Math.abs(up - corner);
  const toUp = Math.abs(left - corner);
  const toCorner = Math.abs(left + up - 2 * corner);
  if (toLeft <= toUp && toLeft <= toCorner) return left;
  return toUp <= toCorner ? up : corner;
}

/** The scale that renders a composition at the sampled size. */
export function sampleScale({ width, height }) {
  return Math.min(1, SAMPLE_SIZE / Math.max(width, height));
}

/**
 * Frames of the first pass, first and last included. Even spacing would show a
 * loop as long as the spacing at one single phase, which looks frozen, so each
 * sample lands at an irregular but fixed place inside its own step.
 */
export function sampleFrames(durationFrames) {
  const last = durationFrames - 1;
  const step = Math.ceil(durationFrames / MAX_SAMPLES);
  const frames = [0];
  for (let index = 1; index * step < last; index += 1) {
    const frame =
      index * step + Math.floor(((index * index * Math.sqrt(11)) % 1) * step);
    if (frame < last) frames.push(frame);
  }
  if (last > 0) frames.push(last);
  return frames;
}

/**
 * One frame reduced to cells of 4 x 4 pixels. Averaging cancels film grain and
 * keeps edges. `detail` is each cell without its surroundings, which removes
 * soft gradients and leaves type, shapes and pictures.
 */
export function measureFrame(frame, bytes) {
  const { width, height, channels, pixels } = decodePng(bytes);
  const columns = Math.floor(width / CELL);
  const rows = Math.floor(height / CELL);
  const color = new Float32Array(columns * rows * 3);
  for (let y = 0; y < rows * CELL; y += 1)
    for (let x = 0; x < columns * CELL; x += 1) {
      const cell = (Math.floor(y / CELL) * columns + Math.floor(x / CELL)) * 3;
      const pixel = (y * width + x) * channels;
      for (let channel = 0; channel < 3; channel += 1)
        color[cell + channel] += pixels[pixel + channel] / (CELL * CELL);
    }
  const detail = new Float32Array(color.length);
  for (let y = 0; y < rows; y += 1)
    for (let x = 0; x < columns; x += 1)
      for (let channel = 0; channel < 3; channel += 1) {
        const at = (y * columns + x) * 3 + channel;
        detail[at] =
          color[at] - neighbourhood(color, { columns, rows, x, y, channel });
      }
  const hasContent =
    share(detail, (at) => Math.abs(detail[at]) > CELL_CHANGE) >= CONTENT_SHARE;
  return { frame, color, detail, hasContent };
}

function neighbourhood(color, { columns, rows, x, y, channel }) {
  let total = 0;
  let count = 0;
  for (let row = Math.max(0, y - 2); row <= Math.min(rows - 1, y + 2); row += 1)
    for (
      let column = Math.max(0, x - 2);
      column <= Math.min(columns - 1, x + 2);
      column += 1
    ) {
      total += color[(row * columns + column) * 3 + channel];
      count += 1;
    }
  return total / count;
}

/** Share of cells, from 0 to 1, where any colour channel passes the test. */
function share(values, isMatch) {
  let matches = 0;
  for (let cell = 0; cell < values.length; cell += 3)
    if (isMatch(cell) || isMatch(cell + 1) || isMatch(cell + 2)) matches += 1;
  return matches / (values.length / 3);
}

function colorChange(before, after) {
  return share(
    before.color,
    (at) => Math.abs(before.color[at] - after.color[at]) > CELL_CHANGE,
  );
}

/** Movement of the content, or of the whole picture when it has no content. */
function movement(before, after) {
  if (!before.hasContent || !after.hasContent)
    return colorChange(before, after);
  return share(before.detail, (at) => {
    const change = Math.abs(before.detail[at] - after.detail[at]);
    return (
      change > CELL_CHANGE &&
      change >
        DETAIL_CHANGE *
          Math.max(Math.abs(before.detail[at]), Math.abs(after.detail[at]))
    );
  });
}

/**
 * Frames the first pass left out that settle what it suggests: every frame in
 * the gaps that changed most, to place their cuts, and a few inside the longest
 * still spans, where a loop may have met the samples at the same phase.
 */
export function refinementFrames(samples, fps) {
  const gaps = samples
    .slice(1)
    .map((after, index) => ({
      from: samples[index].frame,
      to: after.frame,
      change: colorChange(samples[index], after),
    }))
    .filter(({ from, to, change }) => to - from > 1 && change >= CUT_SHARE)
    .sort((left, right) => right.change - left.change || left.from - right.from)
    .slice(0, MAX_REFINED_CUTS)
    .flatMap(({ from, to }) =>
      Array.from({ length: to - from - 1 }, (_, index) => from + index + 1),
    );
  const confirming = findStillSpans(samples, fps)
    .sort((left, right) => spanLength(right) - spanLength(left))
    .slice(0, MAX_CONFIRMED_SPANS)
    .flatMap((span) =>
      [span.startFrame, span.startFrame + Math.floor(spanLength(span) / 2)]
        .flatMap((start) => CONFIRMING_STEPS.map((step) => start + step))
        .filter((frame) => frame < span.endFrame),
    );
  const sampled = new Set(samples.map(({ frame }) => frame));
  return [...new Set([...gaps, ...confirming])]
    .filter((frame) => !sampled.has(frame))
    .sort((left, right) => left - right);
}

function spanLength({ startFrame, endFrame }) {
  return endFrame - startFrame;
}

/** Single frame steps that change far more than the steps around them. */
function findCuts(samples) {
  const steps = [];
  for (let index = 1; index < samples.length; index += 1)
    if (samples[index].frame === samples[index - 1].frame + 1)
      steps.push({
        frame: samples[index].frame,
        change: colorChange(samples[index - 1], samples[index]),
      });
  return steps
    .filter(({ frame, change }) => {
      if (change < CUT_SHARE) return false;
      const around = steps
        .filter(
          (step) =>
            step.frame !== frame &&
            Math.abs(step.frame - frame) <= CUT_NEIGHBOURS,
        )
        .map((step) => step.change)
        .sort((left, right) => left - right);
      return (
        change >= CUT_CONTRAST * (around[Math.floor(around.length / 2)] ?? 0)
      );
    })
    .sort(
      (left, right) => right.change - left.change || left.frame - right.frame,
    )
    .slice(0, MAX_MOTION_CUTS);
}

/**
 * Stretches where every frame matches the first one of the stretch. Comparing
 * with the first frame, not the previous one, lets slow movement add up.
 */
function findStillSpans(samples, fps) {
  const spans = [];
  for (let start = 0; start < samples.length - 1; ) {
    let end = start;
    while (
      end + 1 < samples.length &&
      movement(samples[start], samples[end + 1]) <= STILL_SHARE
    )
      end += 1;
    const startFrame = samples[start].frame;
    const endFrame = samples[end].frame;
    if (endFrame - startFrame >= MIN_STILL_SECONDS * fps) {
      spans.push({ startFrame, endFrame });
      start = end;
    } else start += 1;
  }
  return spans
    .sort((left, right) => spanLength(right) - spanLength(left))
    .slice(0, MAX_STILL_SPANS)
    .sort((left, right) => left.startFrame - right.startFrame);
}

/**
 * The motion report and the full-size frames to render. Samples must be in time
 * order; an empty list means movement was not measured.
 */
export function analyzeMotion(samples, { durationFrames, fps }) {
  const cuts = findCuts(samples).map((cut) => cut.frame);
  return {
    frames: previewFrames(cuts, durationFrames),
    motion: {
      stillSpans: findStillSpans(samples, fps),
      cuts: cuts.toSorted((left, right) => left - right),
    },
  };
}

/** First and last, both sides of the strongest cuts, the rest evenly between. */
function previewFrames(strongestCuts, durationFrames) {
  const fixed = new Set([0, durationFrames - 1]);
  for (const cut of strongestCuts.slice(0, MAX_CUT_PAIRS))
    fixed.add(cut - 1).add(cut);
  const anchors = [...fixed].sort((left, right) => left - right);
  const gaps = anchors
    .slice(1)
    .map((to, index) => ({ from: anchors[index], to, parts: 1 }));
  const total = Math.min(MAX_PREVIEW_FRAMES, durationFrames);
  const spacing = (gap) => (gap.to - gap.from) / gap.parts;
  for (let count = anchors.length; count < total; count += 1)
    gaps.reduce((widest, gap) =>
      spacing(gap) > spacing(widest) ? gap : widest,
    ).parts += 1;
  return [
    0,
    ...gaps.flatMap((gap) =>
      Array.from({ length: gap.parts }, (_, index) =>
        Math.round(gap.from + spacing(gap) * (index + 1)),
      ),
    ),
  ];
}

/**
 * Stills that fit one result. Noisy full-size frames can outgrow it, and fewer
 * frames are worth more than a failed preview: frames away from a cut go first,
 * the first and last never do.
 */
export function fitPreview(media, cuts, limit = MAX_STILL_BYTES) {
  const kept = [...media];
  const isBesideCut = ({ frame }) =>
    cuts.includes(frame) || cuts.includes(frame + 1);
  const size = () => kept.reduce((total, { bytes }) => total + bytes.length, 0);
  while (kept.length > 2 && size() > limit) {
    const interior = kept.slice(1, -1);
    const spare = interior.filter((still) => !isBesideCut(still));
    const candidates = spare.length > 0 ? spare : interior;
    kept.splice(kept.indexOf(candidates[Math.floor(candidates.length / 2)]), 1);
  }
  return kept;
}
