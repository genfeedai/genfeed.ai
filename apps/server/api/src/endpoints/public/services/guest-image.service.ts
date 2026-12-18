import { randomUUID, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { CacheService } from '@api/services/cache/cache.service';
import type { SSMClient } from '@aws-sdk/client-ssm';
import { isCloudDeployment } from '@genfeedai/config';
import { MODEL_KEYS } from '@genfeedai/contracts/constants/model-keys.constant';
import { ConfigService } from '@libs/config/config.service';
import { Traced, traced } from '@libs/tracing/traced';
import {
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { fromContainerMetadata } from '@smithy/credential-provider-imds';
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

let parameters: SSMClient | undefined;

export const readDeviceCheckKey = traced('readDeviceCheckKey', async () => {
  if (!isCloudDeployment()) {
    return credentials.parse(
      JSON.parse(
        await readFile('/run/secrets/genfeed-devicecheck.json', 'utf8'),
      ),
    );
  }
  // Loaded on first use: the SSM client costs every API task several MB at boot.
  const { GetParameterCommand, SSMClient: Client } = await import(
    '@aws-sdk/client-ssm'
  );
  // Never inherit static storage credentials or fall back to a local file on ECS.
  parameters ??= new Client({
    credentials: fromContainerMetadata(),
    maxAttempts: 2,
  });
  const { Parameter } = await parameters.send(
    new GetParameterCommand({
      Name: '/genfeed/devicecheck/production',
      WithDecryption: true,
    }),
    { abortSignal: AbortSignal.timeout(4500) },
  );
  if (Parameter?.Type !== 'SecureString' || !Parameter.Value) {
    throw new Error('DeviceCheck unavailable');
  }
  return credentials.parse(JSON.parse(Parameter.Value));
});

async function deviceCheck(deviceToken: string) {
  const key = await readDeviceCheckKey();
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

export const renderGuestImage = traced(
  'renderGuestImage',
  async (prompt: string, key: string) => {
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
  },
);

export const redeemTrial = traced(
  'redeemTrial',
  async (
    check: Awaited<ReturnType<typeof deviceCheck>>,
    render: () => Promise<string>,
  ) => {
    const bits = await check();
    if (bits.bit0)
      throw new ConflictException('This iPhone has used its free image.');
    const imageUrl = await render();
    await check({ ...bits, bit0: true });
    return { imageUrl };
  },
);

@Traced()
@Injectable()
export class GuestImageService {
  constructor(
    private readonly cache: CacheService,
    private readonly config: ConfigService,
  ) {}
  async generate(deviceToken: string, prompt: string) {
    try {
      const key = this.config.get<string>('FAL_API_KEY');
      if (typeof key !== 'string' || !key) throw new Error('Missing provider');
      const check = await deviceCheck(deviceToken);
      // DeviceCheck tokens rotate. Serialize across replicas rather than locking by token.
      const result = await this.cache.withLock(
        'genfeed:guest-image',
        () => redeemTrial(check, () => renderGuestImage(prompt, key)),
        60,
      );
      if (!result) throw new ServiceUnavailableException();
      return result;
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      throw new ServiceUnavailableException(
        'The free image is unavailable right now. Try again later.',
      );
    }
  }
}
