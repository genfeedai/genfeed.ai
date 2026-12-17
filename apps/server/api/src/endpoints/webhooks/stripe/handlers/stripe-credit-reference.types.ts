export type PurchasedCreditsReference = {
  actorUserId?: string;
  referenceId: string;
  referenceType: string;
};

export type SubscriptionCreditGrantLookup = {
  legacyInvoiceReference?: PurchasedCreditsReference;
  legacyPeriod?: {
    end: Date;
    source: string;
    start: Date;
  };
  reference: PurchasedCreditsReference;
};
