import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import {
  VISUAL_CODE_LIMITS as limits,
  VISUAL_CODE_RENDERER_VERSION as version,
} from '@genfeedai/contracts/constants/visual-code.constant';
import type {
  EditRecipe,
  IEditJob,
  IEditReceipt,
  IVisualSandboxInput,
} from '@genfeedai/contracts/interfaces';
import { z } from 'zod';
import { GenfeedError } from '@/utils/errors';

const execute = promisify(execFile);
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

async function workspacePath(path: string) {
  const root = await realpath(process.cwd());
  const canonical = await realpath(resolve(path));
  const rel = relative(root, canonical);
  if (rel === '..' || rel.startsWith(`..${sep}`))
    throw new GenfeedError('Choose a path inside the current workspace.');
  return canonical;
}

async function motion(job: IEditJob, source: string, destination: string, signal: AbortSignal) {
  if (job.recipe.operation !== 'motion') throw new GenfeedError('Invalid motion recipe.');
  const token = process.env.VISUAL_CODE_RENDERER_TOKEN;
  if (!token || token.length < 32)
    throw new GenfeedError('Configure the isolated local renderer token first.');
  const input: IVisualSandboxInput = {
    assets: [],
    id: job.id,
    mode: 'export',
    outputs: [{ format: 'mp4' }],
    props: {},
    settings: job.recipe.settings,
    sourceCode: await readFile(source, 'utf8'),
  };
  async function request(path: string, body?: IVisualSandboxInput) {
    const response = await fetch(`http://127.0.0.1:8789${path}`, {
      body: body && JSON.stringify(body),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal,
    });
    if (!response.ok) throw new GenfeedError(`Local renderer returned HTTP ${response.status}.`);
    return response;
  }
  const health = await (await request('/health')).json();
  if (
    !z.object({ isReady: z.literal(true), rendererVersion: z.literal(version) }).safeParse(health)
      .success
  )
    throw new GenfeedError('The local sandbox is unavailable or incompatible.');
  const schema = z.object({
    computeSeconds: z.number().nonnegative(),
    finishedAt: z.number().optional(),
    id: z.literal(job.id),
    inputHash: z.literal(digest(JSON.stringify(input))),
    sourceHash: z.literal(digest(input.sourceCode)),
    startedAt: z.number(),
    status: z.enum(['running', 'completed', 'failed', 'cancelled']),
  });
  let receipt = schema.parse(await (await request('/jobs', input)).json());
  while (receipt.status === 'running') {
    await delay(500, undefined, { signal });
    receipt = schema.parse(await (await request(`/jobs/${job.id}`)).json());
  }
  if (receipt.status !== 'completed') throw new GenfeedError(`Local render ${receipt.status}.`);
  const response = await request(`/jobs/${job.id}/result`);
  const chunks: Buffer[] = [];
  let size = 0;
  if (!response.body) throw new GenfeedError('Missing render result.');
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > job.limits.outputBytes + 4) throw new GenfeedError('Render result too large.');
    chunks.push(Buffer.from(chunk));
  }
  const frame = Buffer.concat(chunks);
  if (size < 4 || frame.readUInt32BE(0) !== size - 4)
    throw new GenfeedError('Invalid render frame.');
  const result = z
    .object({
      diagnostics: z.array(z.string()).length(0),
      media: z.tuple([z.object({ bytes: z.base64(), format: z.literal('mp4') })]),
      rendererVersion: z.literal(version),
    })
    .parse(JSON.parse(frame.subarray(4).toString()));
  await writeFile(destination, Buffer.from(result.media[0].bytes, 'base64'), { flag: 'wx' });
  return { ...receipt, toolchain: `genfeed-visual-code@${version}` };
}

async function trim(job: IEditJob, source: string, destination: string, signal: AbortSignal) {
  const recipe = job.recipe;
  if (
    recipe.operation !== 'trim' ||
    !Number.isFinite(recipe.startSeconds) ||
    recipe.startSeconds < 0 ||
    !Number.isFinite(recipe.durationSeconds) ||
    recipe.durationSeconds <= 0
  )
    throw new GenfeedError('Invalid trim interval.');
  const startedAt = Date.now();
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(source, { signal })) hash.update(chunk);
  const sourceHash = hash.digest('hex');
  const env = { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH };
  const { stdout } = await execute('ffmpeg', ['-version'], { env, signal });
  await execute(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-n',
      '-protocol_whitelist',
      'file',
      '-f',
      'mov',
      '-ss',
      String(recipe.startSeconds),
      '-i',
      source,
      '-t',
      String(recipe.durationSeconds),
      '-map',
      '0:v:0',
      '-map',
      '0:a:0?',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-fs',
      String(job.limits.outputBytes + 1),
      '-movflags',
      '+faststart',
      destination,
    ],
    { env, signal }
  );
  const finishedAt = Date.now();
  return {
    computeSeconds: (finishedAt - startedAt) / 1000,
    finishedAt,
    id: job.id,
    inputHash: digest(JSON.stringify({ job, sourceHash })),
    sourceHash,
    startedAt,
    status: 'completed' as const,
    toolchain: stdout.split('\n')[0],
  };
}

export async function runLocalEdit(input: string, output: string, recipe: EditRecipe) {
  const source = await workspacePath(input);
  const folder = await workspacePath(dirname(output));
  const target = join(folder, basename(output));
  const info = await stat(source);
  if (
    !info.isFile() ||
    extname(target) !== '.mp4' ||
    (recipe.operation === 'motion' && info.size > limits.sourceBytes)
  )
    throw new GenfeedError('Expected a local source and an MP4 output.');
  const job: IEditJob = {
    id: randomUUID(),
    inputAssetIds: [],
    limits: { deadlineMs: limits.deadlineMs + 15000, outputBytes: limits.resultBytes },
    outputs: ['mp4'],
    recipe,
    version: 1,
  };
  const signal = AbortSignal.timeout(job.limits.deadlineMs);
  const temp = await mkdtemp(join(folder, '.gf-edit-'));
  const destination = join(temp, 'result.mp4');
  try {
    const result = await (recipe.operation === 'trim' ? trim : motion)(
      job,
      source,
      destination,
      signal
    );
    if ((await stat(destination)).size > job.limits.outputBytes)
      throw new GenfeedError('Output exceeds the local edit limit.');
    const { stdout } = await execute(
      'ffprobe',
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-f',
        'mov',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=nb_frames',
        '-of',
        'csv=p=0',
        destination,
      ],
      { env: { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH }, signal }
    );
    if (!(Number(stdout) > 0)) throw new GenfeedError('No video frames produced.');
    const receipt: IEditReceipt = { ...result, outputAssetIds: [], runner: 'desktop' };
    await link(destination, target);
    return { job, output, receipt };
  } finally {
    await rm(temp, { force: true, recursive: true });
  }
}
