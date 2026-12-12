/** Only internal ids and the discounted total. Matching data stays in PostgreSQL. */
export interface EventPurchaseJobData {
  amountCents: number;
  checkoutId: string;
  orderId: string;
}
