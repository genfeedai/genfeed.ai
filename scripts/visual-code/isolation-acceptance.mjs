import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { lstat, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { promisify } from 'node:util';
import { containerName, dockerArguments, verifyVideo } from './coordinator.mjs';
import { createFixtureMedia } from './create-fixture-media.mjs';
import { motionInput } from './motion-fixtures.mjs';
import {
  DEADLINE_MS,
  decodeFrame,
  encodeFrame,
  RENDERER_VERSION,
  validateInput,
  validateResult,
} from './protocol.mjs';
import {
  assertBrandFontObservations,
  assertEvidenceObservations,
  brandFontInput,
  EVIDENCE_FONT_PATH,
  EVIDENCE_PNG,
  evidenceInput,
} from './render-evidence.fixture.mjs';
import { sha256Prefixed } from './render-evidence.mjs';

const exec = promisify(execFile);
assert.equal(
  process.platform,
  'linux',
  'Actual gVisor acceptance requires Linux.',
);
const artifactOption = process.env.VISUAL_CODE_ARTIFACT_DIR;
if (artifactOption)
  assert.ok(isAbsolute(artifactOption), 'Artifact root must be absolute');
const artifacts = artifactOption ?? resolve('visual-code-artifacts');
await mkdir(artifacts, { recursive: true, mode: 0o700 });
assert.equal((await lstat(artifacts)).isSymbolicLink(), false);
await assert.rejects(lstat(resolve(artifacts, 'evidence.json')), {
  code: 'ENOENT',
});
const gitHead =
  process.env.VISUAL_CODE_ACCEPTANCE_HEAD ??
  (await exec('git', ['rev-parse', 'HEAD'])).stdout.trim();
assert.match(gitHead, /^[a-f0-9]{40}$/);
const runscVersion = (await exec('runsc', ['--version'])).stdout.trim();
const imageId = (
  await exec('docker', [
    'image',
    'inspect',
    'genfeed-visual-code:4.0.530',
    '--format',
    '{{.Id}}',
  ])
).stdout.trim();
assert.match(imageId, /^sha256:[a-f0-9]{64}$/);
const containerFacts = [];

const info = JSON.parse(
  (await exec('docker', ['info', '--format', '{{json .Runtimes}}'])).stdout,
);
assert.ok(info.runsc, 'No fallback is allowed when runsc is missing.');
async function isolated(id, args, input, deadline = DEADLINE_MS) {
  let child;
  try {
    return await new Promise((accept, reject) => {
      child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'] });
      const chunks = [];
      let size = 0;
      const errors = [];
      const stages = {};
      const startedAt = Date.now();
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('deadline'));
      }, deadline);
      child.on('error', reject);
      child.stdin.on('error', () => {});
      child.stdout.on('data', (chunk) => {
        size += chunk.length;
        if (size > 64 * 1024 * 1024 + 4) {
          child.kill('SIGKILL');
          reject(new Error('output_limit'));
        } else chunks.push(chunk);
      });
      child.stderr.on('data', (chunk) => {
        if (errors.length < 4) errors.push(chunk);
        for (const [, stage] of chunk
          .toString()
          .matchAll(/visual-stage:([a-z0-9-]+)\n/g))
          stages[stage] = Date.now() - startedAt;
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        accept({
          code,
          bytes: Buffer.concat(chunks),
          stderr: Buffer.concat(errors).toString(),
          stages,
          elapsedMs: Date.now() - startedAt,
        });
      });
      child.stdin.end(input);
    });
  } finally {
    try {
      for (const operation of ['inspect', 'logs']) {
        const evidence = await exec(
          'docker',
          operation === 'logs'
            ? ['logs', '--tail', '100', containerName(id)]
            : ['inspect', containerName(id)],
          { timeout: 10_000, maxBuffer: 64 * 1024 },
        ).catch((error) => ({
          stdout: error.stdout ?? '',
          stderr: error.stderr ?? error.message,
        }));
        if (operation === 'inspect' && evidence.stdout) {
          const inspected = JSON.parse(evidence.stdout)[0];
          const config = inspected.HostConfig;
          assert.equal(config.Runtime, 'runsc');
          assert.equal(config.NetworkMode, 'none');
          assert.equal(config.ReadonlyRootfs, true);
          assert.equal(config.Privileged, false);
          assert.ok(!inspected.Mounts.some((mount) => mount.Type === 'bind'));
          assert.ok(!config.Binds || config.Binds.length === 0);
          assert.equal(config.Memory, 2 * 1024 * 1024 * 1024);
          assert.equal(config.MemorySwap, 2 * 1024 * 1024 * 1024);
          assert.equal(config.ShmSize, 256 * 1024 * 1024);
          assert.equal(inspected.Config.User, '65532:65532');
          assert.equal(config.NanoCpus, 2 * 1e9);
          assert.equal(config.PidsLimit, 256);
          assert.ok(config.CapDrop.includes('ALL'));
          assert.ok(config.SecurityOpt.includes('no-new-privileges'));
          containerFacts.push({
            id,
            image: inspected.Image,
            runtime: config.Runtime,
            networkMode: config.NetworkMode,
            readonlyRootfs: config.ReadonlyRootfs,
            privileged: config.Privileged,
            mounts: inspected.Mounts,
            memory: config.Memory,
            memorySwap: config.MemorySwap,
            shmSize: config.ShmSize,
            nanoCpus: config.NanoCpus,
            pidsLimit: config.PidsLimit,
            capDrop: config.CapDrop,
            securityOpt: config.SecurityOpt,
            user: inspected.Config.User,
          });
        }
        await writeFile(
          resolve(artifacts, `${id}-${operation}.txt`),
          `${evidence.stdout}\n${evidence.stderr}`.slice(0, 64 * 1024),
        );
      }
    } finally {
      await exec('docker', ['rm', '-f', containerName(id)]).catch(() => {});
      const remaining = await exec('docker', [
        'ps',
        '-aq',
        '--filter',
        `name=^/${containerName(id)}$`,
      ]);
      assert.equal(
        remaining.stdout.trim(),
        '',
        'Container must be removed on every exit.',
      );
    }
  }
}
const source = `import React from 'react';
import {AbsoluteFill,Img,OffthreadVideo,Audio,staticFile,useCurrentFrame,interpolate} from 'remotion';
export function VisualComposition(){const frame=useCurrentFrame();return <AbsoluteFill style={{background:'#141b2d',color:'white',padding:32,fontFamily:'DejaVu Sans'}}><OffthreadVideo src={staticFile('assets/clip')} style={{width:160,height:90}}/><Img src={staticFile('assets/image')} style={{width:48,height:48}}/><Audio src={staticFile('assets/audio')}/><div style={{fontSize:32,transform:'translateY('+interpolate(frame,[0,29],[20,0])+'px)'}}>Visual code acceptance</div></AbsoluteFill>}`;
await createFixtureMedia(artifacts);
const assets = await Promise.all(
  [
    ['image', 'image/png', 'image.png'],
    ['clip', 'video/mp4', 'clip.mp4'],
    ['audio', 'audio/wav', 'audio.wav'],
  ].map(async ([id, mime, file]) => ({
    id,
    mime,
    bytes: (await readFile(resolve(artifacts, file))).toString('base64'),
  })),
);
const input = validateInput({
  id: 'acceptance-hybrid',
  sourceCode: source,
  settings: { width: 640, height: 360, fps: 30, durationFrames: 30 },
  props: {},
  assets,
  outputs: [
    { format: 'mp4' },
    { format: 'png', frame: 0 },
    { format: 'jpeg', frame: 15 },
  ],
  mode: 'export',
});
const rendered = await isolated(
  input.id,
  dockerArguments(input.id),
  encodeFrame(input),
);
const decoded = decodeFrame(rendered.bytes);
await writeFile(
  resolve(artifacts, 'runner-diagnostics.json'),
  JSON.stringify(
    {
      code: rendered.code,
      diagnostics: decoded.diagnostics,
      stderr: rendered.stderr.slice(0, 8192),
    },
    null,
    2,
  ),
);
assert.equal(rendered.code, 0, JSON.stringify(decoded.diagnostics));
const result = validateResult(decoded, input);
assert.deepEqual(result.diagnostics, []);
const mp4 = result.media.find((media) => media.format === 'mp4');
const videoProbe = await verifyVideo(mp4, input);
await writeFile(
  resolve(artifacts, 'video-probe.json'),
  JSON.stringify(videoProbe, null, 2),
);
await assert.rejects(
  verifyVideo(
    { ...mp4, bytes: Buffer.from('0000ftypisom').toString('base64') },
    input,
  ),
  /video_probe_failed/,
);
await assert.rejects(
  verifyVideo(mp4, { ...input, settings: { ...input.settings, width: 642 } }),
  /invalid_video_dimensions_or_codec/,
);
const cancelledProbe = new AbortController();
cancelledProbe.abort();
await assert.rejects(verifyVideo(mp4, input, cancelledProbe.signal));
const interruptedProbe = new AbortController();
const pendingProbe = verifyVideo(mp4, input, interruptedProbe.signal);
queueMicrotask(() => interruptedProbe.abort());
await assert.rejects(pendingProbe);
for (const [index, media] of result.media.entries())
  await writeFile(
    resolve(artifacts, `hybrid-${index}.${media.format}`),
    Buffer.from(media.bytes, 'base64'),
  );
// Every export carries observations read from the real Chromium in the image.
for (const media of result.media) {
  assert.ok(media.evidence, `${media.format} export has render evidence`);
  assert.deepEqual(media.evidence.diagnostics, []);
  assert.deepEqual(
    media.evidence.captures.map((capture) => capture.frame),
    media.format === 'mp4' ? [0, 14, 29] : [media.frame],
  );
  const title = media.evidence.captures[0].textLayers.find(
    (layer) => layer.text === 'Visual code acceptance',
  );
  assert.ok(title, `${media.format} export records its text layer`);
  assert.ok(
    title.platformFonts.some((font) => font.familyName === 'DejaVu Sans'),
    'installed DejaVu Sans is what rendered the requested family',
  );
}
await writeFile(
  resolve(artifacts, 'render-evidence-hybrid.json'),
  JSON.stringify(
    result.media.map(({ format, frame, evidence }) => ({
      format,
      frame,
      evidence,
    })),
    null,
    2,
  ),
);
// Fonts: an owned web font is reported as loaded from its asset, and a family the
// image does not have is reported as a fallback, never as the requested font.
const evidenceCase = validateInput(
  await evidenceInput([{ format: 'png', frame: 2 }], 'acceptance-evidence'),
);
const evidenceRun = await isolated(
  evidenceCase.id,
  dockerArguments(evidenceCase.id),
  encodeFrame(evidenceCase),
);
const evidenceDecoded = decodeFrame(evidenceRun.bytes);
assert.equal(evidenceRun.code, 0, JSON.stringify(evidenceDecoded.diagnostics));
const evidenceResult = validateResult(evidenceDecoded, evidenceCase);
assert.deepEqual(evidenceResult.diagnostics, []);
assertEvidenceObservations(assert, evidenceResult.media[0].evidence, {
  frame: 2,
  fontHash: sha256Prefixed(await readFile(EVIDENCE_FONT_PATH)),
  pngHash: sha256Prefixed(EVIDENCE_PNG),
});
await writeFile(
  resolve(artifacts, 'render-evidence-fonts.json'),
  JSON.stringify(evidenceResult.media[0].evidence, null, 2),
);
// A staged brand font: the renderer declares the face, the composition only names
// the family, and the engine reports the staged asset as the source of the glyphs.
const brandFontCase = validateInput(
  await brandFontInput([{ format: 'png', frame: 2 }], 'acceptance-brand-font'),
);
const brandFontRun = await isolated(
  brandFontCase.id,
  dockerArguments(brandFontCase.id),
  encodeFrame(brandFontCase),
);
const brandFontDecoded = decodeFrame(brandFontRun.bytes);
assert.equal(
  brandFontRun.code,
  0,
  JSON.stringify(brandFontDecoded.diagnostics),
);
const brandFontResult = validateResult(brandFontDecoded, brandFontCase);
assert.deepEqual(brandFontResult.diagnostics, []);
assertBrandFontObservations(assert, brandFontResult.media[0].evidence, {
  frame: 2,
  fontHash: sha256Prefixed(await readFile(EVIDENCE_FONT_PATH)),
  platformFamily: 'Fraunces',
});
await writeFile(
  resolve(artifacts, 'render-evidence-brand-font.json'),
  JSON.stringify(brandFontResult.media[0].evidence, null, 2),
);
// Previews: movement is read from real renders, the frames land either side of a
// cut, and the longest piece at full size stays well inside the job deadline.
const FULL_LENGTH = { width: 1920, height: 1080, fps: 30, durationFrames: 900 };
const motionPreviews = [];
for (const [name, settings, judge] of [
  [
    'hardCut',
    FULL_LENGTH,
    (motion, frames) => {
      assert.deepEqual(motion, { stillSpans: [], cuts: [450] });
      assert.ok(frames.includes(449) && frames.includes(450));
    },
  ],
  [
    'grainOverPush',
    FULL_LENGTH,
    (motion) => assert.deepEqual(motion, { stillSpans: [], cuts: [] }),
  ],
  [
    'frozenMiddle',
    undefined,
    ({ stillSpans }) => {
      assert.equal(stillSpans.length, 1);
      assert.ok(stillSpans[0].startFrame > 30 && stillSpans[0].startFrame < 75);
      assert.ok(stillSpans[0].endFrame > 195 && stillSpans[0].endFrame < 225);
    },
  ],
  [
    'endHold',
    undefined,
    ({ stillSpans }) => {
      assert.equal(stillSpans.length, 1);
      assert.ok(stillSpans[0].startFrame > 180);
      assert.equal(stillSpans[0].endFrame, 299);
    },
  ],
]) {
  const previewInput = validateInput(motionInput(name, { settings }));
  const run = await isolated(
    previewInput.id,
    dockerArguments(previewInput.id),
    encodeFrame(previewInput),
  );
  const preview = decodeFrame(run.bytes);
  assert.equal(run.code, 0, JSON.stringify(preview.diagnostics));
  const { media, motion } = validateResult(preview, previewInput);
  const frames = media.map((still) => still.frame);
  motionPreviews.push({
    name,
    settings: previewInput.settings,
    frames,
    motion,
    elapsedMs: run.elapsedMs,
    stages: run.stages,
    resultBytes: run.bytes.length,
  });
  await writeFile(
    resolve(artifacts, 'motion-previews.json'),
    JSON.stringify(motionPreviews, null, 2),
  );
  assert.equal(frames.length, 8);
  judge(motion, frames);
  assert.ok(
    run.elapsedMs < DEADLINE_MS * 0.75,
    `${name} preview took ${run.elapsedMs} ms`,
  );
}
const attackId = 'acceptance-isolation';
const attack = `const fs=require('node:fs');const cp=require('node:child_process');const assert=require('node:assert/strict');(async()=>{assert.equal(process.env.VISUAL_CODE_RENDERER_TOKEN,undefined);assert.equal(process.env.VISUAL_CODE_TEST_SECRET,undefined);assert.throws(()=>fs.readFileSync('/tmp/visual-code-host-sentinel'));assert.throws(()=>fs.writeFileSync('/runtime/installed-by-attacker','bad'));let denied=false;try{await fetch('https://example.com',{signal:AbortSignal.timeout(3000)})}catch{denied=true}assert.ok(denied);const installation=cp.spawnSync('npm',['install','--offline','--prefix','/runtime','never-installed-package'],{timeout:5000});assert.notEqual(installation.status,0);process.stdout.write('isolation-denied')} )().catch(()=>process.exit(1));`;
await writeFile('/tmp/visual-code-host-sentinel', 'host-only', { flag: 'wx' });
const previousSecret = process.env.VISUAL_CODE_TEST_SECRET;
try {
  process.env.VISUAL_CODE_TEST_SECRET = 'must-not-cross-boundary';
  const args = dockerArguments(attackId);
  args.splice(-1, 1, '-e', attack);
  const attacked = await isolated(attackId, args);
  assert.equal(attacked.code, 0, attacked.stderr);
  assert.equal(attacked.bytes.toString(), 'isolation-denied');
} finally {
  await unlink('/tmp/visual-code-host-sentinel');
  if (previousSecret === undefined) delete process.env.VISUAL_CODE_TEST_SECRET;
  else process.env.VISUAL_CODE_TEST_SECRET = previousSecret;
}
const deadlineId = 'acceptance-deadline';
const deadlineArgs = dockerArguments(deadlineId);
deadlineArgs.splice(-1, 1, '-e', 'while(true){}');
await assert.rejects(
  isolated(deadlineId, deadlineArgs, undefined, 1500),
  /deadline/,
);
await writeFile(
  resolve(artifacts, 'evidence.json'),
  JSON.stringify(
    {
      gitHead,
      timestamp: new Date().toISOString(),
      imageId,
      runscVersion,
      containerFacts,
      rendererVersion: RENDERER_VERSION,
      motionPreviews,
      runtime: 'runsc',
      hybridFormats: ['mp4', 'png', 'jpeg'],
      renderEvidence: {
        hybridObservedFrames: result.media.map(
          (media) => media.evidence.captures.length,
        ),
        webFontReportedFromAsset: true,
        brandFontReportedFromAsset: true,
        forcedFallbackReported: true,
      },
      networkDenied: true,
      hostFilesDenied: true,
      credentialsAbsent: true,
      packageInstallationDenied: true,
      deadlineCleanup: true,
    },
    null,
    2,
  ),
);
process.stdout.write(
  'Actual runsc hybrid-render and isolation acceptance passed.\n',
);
