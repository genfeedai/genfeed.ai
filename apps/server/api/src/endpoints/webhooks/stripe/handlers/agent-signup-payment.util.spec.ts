import { recordAgentSignupPayment } from '@api/endpoints/webhooks/stripe/handlers/agent-signup-payment.util';
import { asPrismaService } from '@libs/prisma/prisma.mock';

const NOW = new Date('2026-12-20T12:00:00.000Z');
const UNPAID_EXPIRY = new Date('2026-12-21T12:00:00.000Z');
const UNPAID_SCOPES = [
  'brands:read',
  'posts:read',
  'posts:draft',
  'credits:read',
];
const paidSession = {
  customer_details: { email: ' Payer@Example.com ' },
  id: 'cs_paid',
  metadata: { offer: 'agent-signup' },
  payment_status: 'paid',
};

function buildDeps() {
  const signup = {
    expiresAt: UNPAID_EXPIRY,
    id: 'signup-1',
    organizationId: 'org-1',
    paidAt: null as Date | null,
  };
  const keys = [
    {
      agentSignupId: 'signup-1',
      expiresAt: UNPAID_EXPIRY,
      id: 'agent-key',
      scopes: UNPAID_SCOPES,
    },
    {
      agentSignupId: null,
      expiresAt: UNPAID_EXPIRY,
      id: 'other-key',
      scopes: UNPAID_SCOPES,
    },
    {
      agentSignupId: 'signup-1',
      expiresAt: UNPAID_EXPIRY,
      id: 'revoked-key',
      isRevoked: true,
      scopes: UNPAID_SCOPES,
    },
  ];
  const evicted: string[] = [];
  const isOpen = (organizationId: string) =>
    signup.organizationId === organizationId && signup.paidAt === null;
  const tables = {
    agentSignup: {
      findFirst: async ({ where }: { where: { organizationId: string } }) =>
        isOpen(where.organizationId) ? { id: signup.id } : null,
      updateMany: async ({
        data,
        where,
      }: {
        data: Partial<typeof signup>;
        where: { organizationId: string };
      }) => {
        if (!isOpen(where.organizationId)) return { count: 0 };
        Object.assign(signup, data);
        return { count: 1 };
      },
    },
    apiKey: {
      updateManyAndReturn: async ({
        data,
        where,
      }: {
        data: { expiresAt: Date; scopes: string[] };
        where: { isRevoked: boolean; metadata: { equals: string } };
      }) =>
        keys
          .filter(
            (key) =>
              key.agentSignupId === where.metadata.equals &&
              Boolean(key.isRevoked) === where.isRevoked,
          )
          .map((key) => Object.assign(key, data)),
    },
  };
  const deps = {
    apiKeys: {
      invalidateVerificationCache: async (id: string) => {
        evicted.push(id);
      },
    },
    prisma: asPrismaService({
      ...tables,
      $transaction: async (run: (tx: typeof tables) => Promise<unknown>) =>
        run(tables),
    }),
  };
  return { deps, evicted, keys, signup };
}

describe('recordAgentSignupPayment', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps the paid workspace and extends only the live key of its agent', async () => {
    const { deps, evicted, keys, signup } = buildDeps();

    await recordAgentSignupPayment(paidSession, 'org-1', deps);

    expect(signup).toMatchObject({
      expiresAt: new Date('2027-12-20T12:00:00.000Z'),
      paidAt: NOW,
    });
    expect(keys.map(({ expiresAt }) => expiresAt)).toEqual([
      new Date('2027-01-19T12:00:00.000Z'),
      UNPAID_EXPIRY,
      UNPAID_EXPIRY,
    ]);
    expect(evicted).toEqual(['agent-key']);
  });

  it('keeps the address typed at checkout, and the session it came from', async () => {
    const { deps, signup } = buildDeps();

    await recordAgentSignupPayment(paidSession, 'org-1', deps);

    expect(signup).toMatchObject({
      checkoutSessionId: 'cs_paid',
      payerEmail: 'payer@example.com',
    });
  });

  it('lets only the live key of its agent generate images and videos', async () => {
    const { deps, keys } = buildDeps();

    await recordAgentSignupPayment(paidSession, 'org-1', deps);

    expect(keys.map(({ scopes }) => scopes)).toEqual([
      [
        ...UNPAID_SCOPES,
        'images:read',
        'images:create',
        'videos:read',
        'videos:create',
      ],
      UNPAID_SCOPES,
      UNPAID_SCOPES,
    ]);
  });

  it('changes nothing when Stripe delivers the payment again', async () => {
    const { deps, keys, signup } = buildDeps();
    await recordAgentSignupPayment(paidSession, 'org-1', deps);
    vi.setSystemTime(new Date('2026-12-25T12:00:00.000Z'));

    await recordAgentSignupPayment(paidSession, 'org-1', deps);

    expect(signup.paidAt).toEqual(NOW);
    expect(keys[0]?.expiresAt).toEqual(new Date('2027-01-19T12:00:00.000Z'));
  });

  it.each([
    ['another purchase', { ...paidSession, metadata: {} }, 'org-1'],
    [
      'an unpaid session',
      { ...paidSession, payment_status: 'unpaid' },
      'org-1',
    ],
    ['another organization', paidSession, 'org-2'],
  ])('ignores %s', async (_label, session, organizationId) => {
    const { deps, evicted, keys, signup } = buildDeps();

    await recordAgentSignupPayment(session, organizationId, deps);

    expect(signup).toMatchObject({ expiresAt: UNPAID_EXPIRY, paidAt: null });
    expect(keys[0]?.scopes).toEqual(UNPAID_SCOPES);
    expect(evicted).toEqual([]);
  });
});
