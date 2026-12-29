/**
 * An organization with a subscription, for the check that keeps one that never
 * paid from scheduling and publishing on the hosted product.
 */
export const paidOrganization = {
  findFirst: async () => ({
    billingAccount: null,
    creditTransactions: [],
    isProactiveOnboarding: false,
    subscriptions: [{ id: 'subscription-1' }],
    user: { userSubscription: null },
    warmupAccounts: [],
  }),
};
