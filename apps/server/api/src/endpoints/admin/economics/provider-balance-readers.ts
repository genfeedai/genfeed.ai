import {
  readBilling,
  readFalBalance,
} from '@api/services/integrations/_shared/provider-balance.util';
import type { IProviderBalance } from '@genfeedai/contracts/interfaces';
import type { HttpService } from '@nestjs/axios';
import { z } from 'zod';

type Reading = {
  balance: number;
  unit: NonNullable<IProviderBalance['unit']>;
  note?: string;
};

export interface PlatformProvider {
  provider: IProviderBalance['provider'];
  name: string;
  key: string;
  accountKey?: string;
  read?: (
    http: HttpService,
    key: string,
    account?: string,
  ) => Promise<Reading | null>;
  permission?: string;
}

const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });
const usd = (balance: number): Reading => ({ balance, unit: 'USD' });
const credits = (balance: number): Reading => ({ balance, unit: 'credits' });
const twilioSid = z.string().regex(/^AC[a-f0-9]{32}$/i);

const twilioBalance = z.object({
  balance: z
    .string()
    .regex(/^-?\d+(?:\.\d+)?$/)
    .transform(Number)
    .pipe(z.number()),
  currency: z.enum(['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'BRL', 'INR']),
});
const pool = z.object({ remaining: z.number() }).nullish();
const heygenUser = z.object({
  data: z.discriminatedUnion('billing_type', [
    z.object({
      billing_type: z.literal('wallet'),
      wallet: z.object({
        currency: z.enum(['usd', 'credits']),
        remaining_balance: z.number(),
      }),
    }),
    z.object({
      billing_type: z.literal('subscription'),
      subscription: z.object({
        credits: z.object({ premium_credits: pool, add_on_credits: pool }),
      }),
    }),
    z.object({
      billing_type: z.literal('usage_based'),
      usage_based: z.object({
        remaining_credits: z.number().nullish(),
        spending_cap_usd: z.number().nullish(),
        spending_current_usd: z.number().nullish(),
      }),
    }),
  ]),
});

async function readHeygen(
  http: HttpService,
  key: string,
): Promise<Reading | null> {
  const { data } = await readBilling(
    http,
    'https://api.heygen.com/v3/users/me',
    { 'x-api-key': key },
    heygenUser,
  );
  switch (data.billing_type) {
    case 'wallet':
      return data.wallet.currency === 'usd'
        ? usd(data.wallet.remaining_balance)
        : credits(data.wallet.remaining_balance);
    case 'subscription': {
      const { premium_credits, add_on_credits } = data.subscription.credits;
      if (!premium_credits && !add_on_credits) return null;
      return credits(
        (premium_credits?.remaining ?? 0) + (add_on_credits?.remaining ?? 0),
      );
    }
    case 'usage_based': {
      const { remaining_credits, spending_cap_usd, spending_current_usd } =
        data.usage_based;
      if (remaining_credits != null) return credits(remaining_credits);
      if (spending_cap_usd == null || spending_current_usd == null) return null;
      return {
        ...usd(spending_cap_usd - spending_current_usd),
        note: 'Remaining spending cap',
      };
    }
  }
}

// Only configured platform integrations belong here. No BYOK resolver, arbitrary
// target URL, account metadata or upstream message is part of a reading.
export const PLATFORM_PROVIDERS: readonly PlatformProvider[] = [
  {
    provider: 'fal',
    name: 'fal.ai',
    key: 'FAL_API_KEY',
    read: readFalBalance,
    permission: 'billing:usage:read',
  },
  {
    provider: 'replicate',
    name: 'Replicate',
    key: 'REPLICATE_KEY',
  },
  {
    provider: 'twitter',
    name: 'X',
    key: 'TWITTER_BEARER_TOKEN',
    permission: 'the X app bearer token and credit access',
    async read(http, key) {
      // The payer total already includes free grants and any prepaid overdraft.
      const { data } = await readBilling(
        http,
        'https://api.x.com/2/usage/credits',
        bearer(key),
        z.object({
          data: z.object({ total_balance: z.number().nonnegative() }),
        }),
      );
      return usd(data.total_balance);
    },
  },
  {
    provider: 'heygen',
    name: 'HeyGen',
    key: 'HEYGEN_KEY',
    read: readHeygen,
  },
  {
    provider: 'elevenlabs',
    name: 'ElevenLabs',
    key: 'ELEVENLABS_API_KEY',
    permission: 'user read access',
    async read(http, key) {
      const data = await readBilling(
        http,
        'https://api.elevenlabs.io/v1/user/subscription',
        { 'xi-api-key': key },
        z.object({ character_limit: z.number(), character_count: z.number() }),
      );
      return {
        balance: data.character_limit - data.character_count,
        unit: 'characters',
      };
    },
  },
  {
    provider: 'openrouter',
    name: 'OpenRouter',
    key: 'OPENROUTER_API_KEY',
    permission: 'account credits access (may require a management key)',
    async read(http, key) {
      const { data } = await readBilling(
        http,
        'https://openrouter.ai/api/v1/credits',
        bearer(key),
        z.object({
          data: z.object({
            total_credits: z.number(),
            total_usage: z.number(),
          }),
        }),
      );
      return usd(data.total_credits - data.total_usage);
    },
  },
  {
    provider: 'beatapi',
    name: 'BeatAPI',
    key: 'BEATAPI_API_KEY',
    permission: 'usage:read access',
    async read(http, key) {
      const usage = z.object({ credit_balance: z.number() });
      const result = await readBilling(
        http,
        'https://api.beatapi.io/v1/usage?period=24h',
        bearer(key),
        z.union([z.object({ data: usage }), usage]),
      );
      return usd(('data' in result ? result.data : result).credit_balance);
    },
  },
  {
    provider: 'crun',
    name: 'Crun',
    key: 'CRUN_API_KEY',
    async read(http, key) {
      const { data } = await readBilling(
        http,
        'https://api.crun.ai/api/v1/client/account/balance',
        { 'x-api-key': key },
        z.object({
          code: z.literal(200),
          data: z.object({ balance: z.number() }),
        }),
      );
      return credits(data.balance);
    },
  },
  {
    provider: 'hedra',
    name: 'Hedra',
    key: 'HEDRA_KEY',
    permission: 'v3 API wallet access',
    async read(http, key) {
      const data = await readBilling(
        http,
        'https://api.hedra.com/v3/balance',
        bearer(key),
        z.object({
          balance: z.number(),
          currency: z.literal('USD').optional(),
        }),
      );
      return usd(data.balance);
    },
  },
  {
    provider: 'leonardoai',
    name: 'Leonardo.Ai',
    key: 'LEONARDO_KEY',
    async read(http, key) {
      const {
        user_details: [account],
      } = await readBilling(
        http,
        'https://cloud.leonardo.ai/api/rest/v1/me',
        bearer(key),
        z.object({
          user_details: z.tuple([
            z.object({
              apiPaidTokens: z.number().nullable(),
              apiSubscriptionTokens: z.number(),
            }),
          ]),
        }),
      );
      return {
        balance: (account.apiPaidTokens ?? 0) + account.apiSubscriptionTokens,
        unit: 'tokens',
      };
    },
  },
  {
    provider: 'mureka',
    name: 'Mureka',
    key: 'MUREKA_API_KEY',
    async read(http, key) {
      const data = await readBilling(
        http,
        'https://api.mureka.ai/v1/account/billing',
        bearer(key),
        z.object({ balance: z.number() }),
      );
      return usd(data.balance / 100);
    },
  },
  {
    provider: 'twilio',
    name: 'Twilio',
    key: 'WHATSAPP_TWILIO_AUTH_TOKEN',
    accountKey: 'WHATSAPP_TWILIO_ACCOUNT_SID',
    async read(http, key, account) {
      const sid = twilioSid.parse(account);
      const data = await readBilling(
        http,
        `https://api.twilio.com/2010-04-01/Accounts/${sid}/Balance.json`,
        {
          Authorization: `Basic ${Buffer.from(`${sid}:${key}`).toString('base64')}`,
        },
        twilioBalance,
      );
      return { balance: data.balance, unit: data.currency };
    },
  },
  {
    provider: 'giphy',
    name: 'GIPHY',
    key: 'GIPHY_API_KEY',
  },
  {
    provider: 'anthropic',
    name: 'Anthropic',
    key: 'ANTHROPIC_API_KEY',
  },
  {
    provider: 'apify',
    name: 'Apify',
    key: 'APIFY_API_TOKEN',
  },
  {
    provider: 'argil',
    name: 'Argil',
    key: 'ARGIL_KEY',
  },
  {
    provider: 'fliq',
    name: 'Fliq',
    key: 'FLIQ_API_KEY',
  },
  {
    provider: 'higgsfield',
    name: 'Higgsfield',
    key: 'HIGGSFIELD_API_KEY',
  },
  {
    provider: 'klingai',
    name: 'Kling AI',
    key: 'KLINGAI_KEY',
  },
  {
    provider: 'newsapi',
    name: 'News API',
    key: 'NEWS_API_KEY',
  },
  {
    provider: 'openai',
    name: 'OpenAI',
    key: 'OPENAI_API_KEY',
  },
  {
    provider: 'opuspro',
    name: 'OpusClip',
    key: 'OPUS_PRO_KEY',
  },
  {
    provider: 'typesafe',
    name: 'TypeSafe Jev',
    key: 'TYPESAFE_API_KEY',
  },
  {
    provider: 'unipile',
    name: 'Unipile',
    key: 'UNIPILE_API_KEY',
  },
];
