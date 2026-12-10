'use client';

import type { SettingsModalScope } from '@genfeedai/contracts/constants';
import dynamic from 'next/dynamic';
import type { ComponentType } from 'react';
import type { SettingsOrganizationSubscriptionRouteProps } from '@/features/settings/props/subscription-page.props';

const LOADING = () => null;

/**
 * What a route gives its page. The billing pages read the organization from
 * `params`, so the modal passes the same promise a route would.
 */
type SettingsModalPageProps = SettingsOrganizationSubscriptionRouteProps;

function page(
  load: () => Promise<{ default: ComponentType<SettingsModalPageProps> }>,
): ComponentType<SettingsModalPageProps> {
  return dynamic(load, { loading: LOADING });
}

/**
 * The pages the Settings modal can show, keyed by the last segment of the
 * menu item's path. Each is the component its route renders, so a page has
 * one implementation whether it is opened in the modal or on its own URL.
 * Models and the scene elements are not here: they own a toolbar of their own.
 */
export const SETTINGS_MODAL_PAGES: Record<
  SettingsModalScope,
  Record<string, ComponentType<SettingsModalPageProps>>
> = {
  brand: {
    agent: page(
      () =>
        import('@app/(protected)/[orgSlug]/[brandSlug]/settings/agent/page'),
    ),
    'brand-kit': page(
      () =>
        import(
          '@app/(protected)/[orgSlug]/[brandSlug]/settings/brand-kit/page'
        ),
    ),
    knowledge: page(
      () =>
        import(
          '@app/(protected)/[orgSlug]/[brandSlug]/settings/knowledge/page'
        ),
    ),
    links: page(
      () =>
        import('@app/(protected)/[orgSlug]/[brandSlug]/settings/links/page'),
    ),
    'posting-sets': page(
      () =>
        import(
          '@app/(protected)/[orgSlug]/[brandSlug]/settings/posting-sets/page'
        ),
    ),
    profile: page(
      () =>
        import('@app/(protected)/[orgSlug]/[brandSlug]/settings/profile/page'),
    ),
    publishing: page(
      () =>
        import(
          '@app/(protected)/[orgSlug]/[brandSlug]/settings/publishing/page'
        ),
    ),
    readiness: page(
      () =>
        import(
          '@app/(protected)/[orgSlug]/[brandSlug]/settings/readiness/page'
        ),
    ),
    'rss-sources': page(
      () =>
        import(
          '@app/(protected)/[orgSlug]/[brandSlug]/settings/rss-sources/page'
        ),
    ),
    skills: page(
      () =>
        import('@app/(protected)/[orgSlug]/[brandSlug]/settings/skills/page'),
    ),
    usage: page(
      () =>
        import('@app/(protected)/[orgSlug]/[brandSlug]/settings/usage/page'),
    ),
  },
  organization: {
    agents: page(
      () =>
        import(
          '@app/(protected)/[orgSlug]/~/settings/(organization)/agents/page'
        ),
    ),
    brands: page(
      () => import('@app/(protected)/[orgSlug]/~/settings/brands/page'),
    ),
    credits: page(
      () =>
        import(
          '@app/(protected)/[orgSlug]/~/settings/(organization)/credits/page'
        ),
    ),
    earnings: page(
      () =>
        import(
          '@app/(protected)/[orgSlug]/~/settings/(organization)/earnings/page'
        ),
    ),
    general: page(
      () =>
        import(
          '@app/(protected)/[orgSlug]/~/settings/(organization)/general/page'
        ),
    ),
    members: page(
      () =>
        import(
          '@app/(protected)/[orgSlug]/~/settings/(organization)/members/page'
        ),
    ),
    memory: page(
      () =>
        import(
          '@app/(protected)/[orgSlug]/~/settings/(organization)/memory/page'
        ),
    ),
    modules: page(
      () =>
        import(
          '@app/(protected)/[orgSlug]/~/settings/(organization)/modules/page'
        ),
    ),
    referrals: page(
      () =>
        import(
          '@app/(protected)/[orgSlug]/~/settings/(organization)/referrals/page'
        ),
    ),
    subscription: page(
      () =>
        import(
          '@app/(protected)/[orgSlug]/~/settings/(organization)/subscription/page'
        ),
    ),
    usage: page(
      () =>
        import(
          '@app/(protected)/[orgSlug]/~/settings/(organization)/usage/page'
        ),
    ),
  },
  personal: {
    about: page(() => import('@app/(protected)/settings/about/page')),
    desktop: page(() => import('@app/(protected)/settings/desktop/page')),
    help: page(() => import('@app/(protected)/settings/help/page')),
    notifications: page(
      () => import('@app/(protected)/settings/notifications/page'),
    ),
    personal: page(() => import('@app/(protected)/settings/personal/page')),
    progress: page(() => import('@app/(protected)/settings/progress/page')),
  },
};
