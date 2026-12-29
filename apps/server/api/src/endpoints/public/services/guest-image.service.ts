import { randomUUID, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { CacheService } from '@api/services/cache/cache.service';
import { isFalExhaustedBalance } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import type { SSMClient } from '@aws-sdk/client-ssm';
import { isCloudDeployment } from '@genfeedai/config';
import { MODEL_KEYS } from '@genfeedai/contracts/constants/model-keys.constant';
import type { RoutedModelDispatch } from '@genfeedai/contracts/interfaces';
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

const schnell = MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL;
const pendingPrediction = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]+$/),
  status: z.enum(['starting', 'processing']),
});
const prediction = z.object({
  status: z.literal('succeeded'),
  error: z.null(),
  model: z.literal(schnell),
  input: z.object({ disable_safety_checker: z.literal(false) }),
  output: z.tuple([z.url()]),
});
class GuestImageRefusal extends Error {}

function trustedOutput(value: string, host: string) {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !(url.hostname === host || url.hostname.endsWith(`.${host}`))
  )
    throw new Error('Invalid image');
  return url.href;
}

export const renderGuestImage = traced(
  'renderGuestImage',
  async (
    prompt: string,
    key: string,
    signal: AbortSignal = AbortSignal.timeout(18000),
  ) => {
    const response = await fetch(
      `https://fal.run/${MODEL_KEYS.FAL_FLUX_SCHNELL}`,
      {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: {
          Authorization: `Key ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(falInput(prompt)),
      },
    );
    const body: unknown = await response.json();
    if (isFalExhaustedBalance({ status: response.status, body }))
      throw new GuestImageRefusal();
    if (!response.ok) throw new Error('Generation failed');
    const result = imageResult.parse(body);
    return trustedOutput(result.images[0].url, 'fal.media');
  },
);

function falInput(prompt: string) {
  return {
    prompt,
    image_size: 'square_hd',
    num_images: 1,
    num_inference_steps: 4,
    enable_safety_checker: true,
  };
}

async function renderReplicate(
  prompt: string,
  key: string,
  signal: AbortSignal,
) {
  const headers = { Authorization: `Bearer ${key}` };
  const response = await fetch(
    `https://api.replicate.com/v1/models/${schnell}/predictions`,
    {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        Prefer: 'wait=15',
        'Cancel-After': '18s',
      },
      body: JSON.stringify({
        input: {
          prompt,
          aspect_ratio: '1:1',
          megapixels: '1',
          num_inference_steps: 4,
          num_outputs: 1,
          output_format: 'jpg',
          go_fast: false,
          disable_safety_checker: false,
        },
      }),
    },
  );
  // Only a rejection of creation can start a different provider. A status
  // error, missing URL or timeout may follow acceptance of the original job.
  if (response.status === 402) throw new GuestImageRefusal();
  if (!response.ok) throw new Error('Generation failed');
  let body: unknown = await response.json();
  for (;;) {
    const job = pendingPrediction.safeParse(body);
    if (!job.success) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
    const status = await fetch(
      `https://api.replicate.com/v1/predictions/${job.data.id}`,
      { headers, redirect: 'error', signal },
    );
    if (!status.ok) throw new Error('Prediction unavailable');
    body = await status.json();
  }
  // Require confirmation that screening stayed on and exactly one output
  // on a successful, terminal prediction.
  return trustedOutput(prediction.parse(body).output[0], 'replicate.delivery');
}

export const renderGuestOffer = traced(
  'renderGuestOffer',
  async (
    prompt: string,
    config: ConfigService,
    pricing: ModelCreditQuoteService,
  ) => {
    // The platform pays. This lookup only selects the compatible active offers,
    // inside the existing lock and after DeviceCheck has admitted the visitor.
    const quote = await pricing.quoteSnapshotByKey(schnell, {
      width: 1024,
      height: 1024,
      outputs: 1,
      requests: 1,
      providerInput: falInput(prompt),
    });
    const route = quote.routedDispatch;
    if (!route) throw new Error('No guest offer');
    const signal = AbortSignal.timeout(18000);
    const submit = (offer: RoutedModelDispatch) => {
      const replicate =
        offer.provider === 'replicate' && offer.endpoint === schnell;
      if (
        !replicate &&
        !(
          offer.provider === 'fal' &&
          offer.endpoint === MODEL_KEYS.FAL_FLUX_SCHNELL
        )
      )
        throw new Error('Unexpected guest offer');
      const key = config.get<string>(
        replicate ? 'REPLICATE_KEY' : 'FAL_API_KEY',
      );
      if (typeof key !== 'string' || !key.trim())
        throw new Error('Missing provider');
      return replicate
        ? renderReplicate(prompt, key, signal)
        : renderGuestImage(prompt, key, signal);
    };
    try {
      return await submit(route);
    } catch (error) {
      if (
        !(error instanceof GuestImageRefusal) ||
        signal.aborted ||
        !route.fallback
      )
        throw error;
      return submit(route.fallback);
    }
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
    private readonly pricing: ModelCreditQuoteService,
  ) {}
  async generate(deviceToken: string, prompt: string) {
    try {
      const check = await deviceCheck(deviceToken);
      // DeviceCheck tokens rotate. Serialize across replicas rather than locking by token.
      const result = await this.cache.withLock(
        'genfeed:guest-image',
        () =>
          redeemTrial(check, () =>
            renderGuestOffer(prompt, this.config, this.pricing),
          ),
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
