import { formatPrice } from '@genfeedai/pricing';

const STARTING_MONTHLY_PRICE = 999;

export const serviceOffering = {
  name: 'Done with you',
  cta: 'Book a call',
  startingMonthlyPrice: STARTING_MONTHLY_PRICE,
  priceLabel: `From ${formatPrice(STARTING_MONTHLY_PRICE)}/month`,
  priceNote: '3-month minimum, ad budget and running costs on top',
  offerDescription:
    'A retainer with a 3-month minimum. Ad budget and running costs such as generation are billed on top.',
  description:
    'We run your content with you inside Genfeed: content every day, a weekly recap call and a monthly KPI review.',
  includes: [
    'Content every day',
    'Weekly recap call',
    'Monthly KPI review',
    '3-month minimum',
    'Usage and ads billed on top',
  ],
  process: [
    {
      step: 'Book a call',
      description: 'We look at your channels, goals and fit.',
    },
    {
      step: 'Discovery',
      description: 'Week one is discovery and the plan for the weeks after.',
    },
    {
      step: 'Production',
      description:
        'We make and schedule content in your own Genfeed workspace every day.',
    },
    {
      step: 'Recap and review',
      description:
        'A recap call every week and a KPI review at the end of each month.',
    },
  ],
};
