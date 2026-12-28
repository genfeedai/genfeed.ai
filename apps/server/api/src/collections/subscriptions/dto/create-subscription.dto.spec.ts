import { CreateSubscriptionDto } from '@api/collections/subscriptions/dto/create-subscription.dto';
import {
  ONBOARDING_STARTER_OFFER,
  ONBOARDING_STARTER_PACK,
} from '@genfeedai/pricing';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateCheckoutSessionDto } from './create-subscription.dto';

describe('CreateSubscriptionDto', () => {
  it('should be defined', () => {
    expect(CreateSubscriptionDto).toBeDefined();
  });

  describe('validation', () => {
    it('should create an instance', () => {
      const dto = new CreateSubscriptionDto();
      expect(dto).toBeInstanceOf(CreateSubscriptionDto);
    });
  });
});

describe('CreateCheckoutSessionDto — quantity validation', () => {
  it('fails validation when quantity is below the minimum', async () => {
    const instance = plainToInstance(CreateCheckoutSessionDto, {
      quantity: 500,
      stripePriceId: 'price_abc123',
    });

    const errors = await validate(instance);
    const quantityError = errors.find((error) => error.property === 'quantity');

    expect(quantityError).toBeDefined();
    expect(Object.keys(quantityError?.constraints ?? {})).toContain('min');
  });

  it('passes validation when quantity is at or above the minimum', async () => {
    const instance = plainToInstance(CreateCheckoutSessionDto, {
      quantity: 1500,
      stripePriceId: 'price_abc123',
    });

    const errors = await validate(instance);

    expect(errors.some((error) => error.property === 'quantity')).toBe(false);
  });

  it('passes validation when quantity is omitted', async () => {
    const instance = plainToInstance(CreateCheckoutSessionDto, {
      stripePriceId: 'price_abc123',
    });

    const errors = await validate(instance);

    expect(errors.some((error) => error.property === 'quantity')).toBe(false);
  });

  it('coerces numeric string quantity before validation', async () => {
    const instance = plainToInstance(CreateCheckoutSessionDto, {
      quantity: '1500',
      stripePriceId: 'price_abc123',
    });

    const errors = await validate(instance);

    expect(errors.some((error) => error.property === 'quantity')).toBe(false);
    expect(instance.quantity).toBe(1500);
  });
});

describe('CreateCheckoutSessionDto — the $5 start', () => {
  async function invalidFields(body: Record<string, unknown>) {
    const errors = await validate(
      plainToInstance(CreateCheckoutSessionDto, {
        stripePriceId: 'price_abc123',
        ...body,
      }),
      { forbidNonWhitelisted: true, whitelist: true },
    );
    return errors.map((error) => error.property);
  }

  it('accepts the amount the onboarding sends, below the top-up minimum', async () => {
    expect(
      await invalidFields({
        offer: ONBOARDING_STARTER_OFFER,
        quantity: ONBOARDING_STARTER_PACK.credits,
      }),
    ).toEqual([]);
  });

  it.each([
    ['another amount', { offer: ONBOARDING_STARTER_OFFER, quantity: 1 }],
    ['no offer', { quantity: ONBOARDING_STARTER_PACK.credits }],
  ])('refuses the amount below the minimum with %s', async (_case, body) => {
    expect(await invalidFields(body)).toEqual(['quantity']);
  });

  it('refuses an unknown offer', async () => {
    expect(
      await invalidFields({
        offer: 'half-price',
        quantity: ONBOARDING_STARTER_PACK.credits,
      }),
    ).toEqual(expect.arrayContaining(['offer', 'quantity']));
  });
});

describe('CreateCheckoutSessionDto — organization the payer was shown', () => {
  async function organizationErrors(organizationId: unknown) {
    const errors = await validate(
      plainToInstance(CreateCheckoutSessionDto, {
        organizationId,
        stripePriceId: 'price_abc123',
      }),
      { forbidNonWhitelisted: true, whitelist: true },
    );
    return errors.filter((error) => error.property === 'organizationId');
  }

  it.each([undefined, 'cmorganization00000000001'])(
    'accepts %s',
    async (organizationId) => {
      expect(await organizationErrors(organizationId)).toEqual([]);
    },
  );

  it.each([null, '', 'acme', 42])('rejects %j', async (organizationId) => {
    expect(await organizationErrors(organizationId)).toHaveLength(1);
  });
});
