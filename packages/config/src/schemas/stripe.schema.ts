import Joi from 'joi';

import { conditionalRequired } from '../helpers';

/**
 * Stripe payments config
 */
export const stripeSchema = {
  STRIPE_API_VERSION: Joi.string().default('2026-11-18.endive'),
  STRIPE_PRICE_PAYG: conditionalRequired(),
  STRIPE_PRICE_SKILLS_PRO: Joi.string().optional(),
  STRIPE_PRICE_SUBSCRIPTION_CREATOR_MONTHLY: Joi.string()
    .pattern(/^price_[A-Za-z0-9]+$/)
    .optional(),
  STRIPE_PRICE_SUBSCRIPTION_ENTERPRISE_MONTHLY: Joi.string().optional(),
  STRIPE_PRICE_SUBSCRIPTION_PRO_MONTHLY: Joi.string()
    .pattern(/^price_[A-Za-z0-9]+$/)
    .optional(),
  STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY: Joi.string()
    .pattern(/^price_[A-Za-z0-9]+$/)
    .optional(),
  STRIPE_PRICE_SUBSCRIPTION_TEAM_MONTHLY: Joi.string()
    .pattern(/^price_[A-Za-z0-9]+$/)
    .optional(),
  STRIPE_PUBLISHABLE_KEY: conditionalRequired(),
  STRIPE_SECRET_KEY: conditionalRequired(),
  STRIPE_WEBHOOK_SIGNING_SECRET: conditionalRequired(),
};
