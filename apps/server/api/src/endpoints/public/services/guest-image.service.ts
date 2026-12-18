import { randomUUID, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { MODEL_KEYS } from '@genfeedai/contracts/constants/model-keys.constant';
import { ConfigService } from '@libs/config/config.service';
import {
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { z } from 'zod';

const credentials = z.object({
  teamId: z.string().length(10),
  keyId: z.string().length(10),
  privateKey: z.string().min(1),
});
const state = z.object({ bit0: z.boolean(), bit1: z.boolean() });
const imageResult = z.object({
  images: z.array(z.object({ url: z.string().url() })).length(1),
  has_nsfw_concepts: z.tuple([z.literal(false)]),
});
function encode(value: object) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

async function deviceCheck(deviceToken: string) {
  const key = credentials.parse(
    JSON.parse(await readFile('/run/secrets/genfeed-devicecheck.json', 'utf8')),
  );
  const body = `${encode({ alg: 'ES256', kid: key.keyId })}.${encode({ iss: key.teamId, iat: Math.floor(Date.now() / 1000) })}`;
  const signature = sign('sha256', Buffer.from(body), {
    key: key.privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url');
  return async (bits?: z.infer<typeof state>) => {
    const url = bits
      ? 'https://api.devicecheck.apple.com/v1/update_two_bits'
      : 'https://api.devicecheck.apple.com/v1/query_two_bits';
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(4500),
      headers: {
        Authorization: `Bearer ${body}.${signature}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        device_token: deviceToken,
        transaction_id: randomUUID(),
        timestamp: Date.now(),
        ...bits,
      }),
    });
    if (response.status !== 200) throw new Error('Eligibility unavailable');
    const raw = (await response.text()).trim();
    if (bits) return bits;
    if (raw === 'Bit State Not Found' || raw === 'No bit state found')
      return { bit0: false, bit1: false };
    return state.parse(JSON.parse(raw));
  };
}

export async function renderGuestImage(prompt: string, key: string) {
  const response = await fetch(
    `https://fal.run/${MODEL_KEYS.FAL_FLUX_SCHNELL}`,
    {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(18000),
      headers: {
        Authorization: `Key ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        prompt,
        image_size: 'square_hd',
        num_images: 1,
        num_inference_steps: 4,
        enable_safety_checker: true,
      }),
    },
  );
  if (!response.ok) throw new Error('Generation failed');
  const result = imageResult.parse(await response.json());
  const url = new URL(result.images[0].url);
  if (
    url.protocol !== 'https:' ||
    !(url.hostname === 'fal.media' || url.hostname.endsWith('.fal.media'))
  )
    throw new Error('Invalid image');
  return url.href;
}

export async function redeemTrial(
  check: Awaited<ReturnType<typeof deviceCheck>>,
  render: () => Promise<string>,
) {
  const bits = await check();
  if (bits.bit0)
    throw new ConflictException('This iPhone has used its free image.');
  const imageUrl = await render();
  await check({ ...bits, bit0: true });
  return { imageUrl };
}

@Injectable()
export class GuestImageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}
  async generate(deviceToken: string, prompt: string) {
    try {
      const key = this.config.get<string>('FAL_API_KEY');
      if (typeof key !== 'string' || !key) throw new Error('Missing provider');
      const check = await deviceCheck(deviceToken);
      // DeviceCheck tokens rotate. Serialize across replicas rather than locking by token.
      return await this.prisma.$transaction(
        async (tx) => {
          const [lock] = await tx.$queryRaw<
            { acquired: boolean }[]
          >`SELECT pg_try_advisory_xact_lock(hashtextextended('genfeed:guest-image', 0)) AS acquired`;
          if (!lock?.acquired) throw new ServiceUnavailableException();
          return redeemTrial(check, () => renderGuestImage(prompt, key));
        },
        { timeout: 32000 },
      );
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      throw new ServiceUnavailableException(
        'The free image is unavailable right now. Try again later.',
      );
    }
  }
}
