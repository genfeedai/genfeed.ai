/* @vitest-environment jsdom */

import StudioClipperProjectRoute from '@app/(protected)/[orgSlug]/[brandSlug]/clipper/[projectId]/StudioClipperProjectRoute';
import MotionProjectRoute from '@app/(protected)/[orgSlug]/[brandSlug]/motion/[projectId]/MotionProjectRoute';
import StudioTurboProjectRoute from '@app/(protected)/[orgSlug]/[brandSlug]/turbo/[projectId]/StudioTurboProjectRoute';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { StudioProjectPageProps } from '@/props/pages/page.props';

// What the client router holds after picking a brand on a brandless link.
vi.mock('next/navigation', () => ({
  useParams: () => ({ projectId: '%%drp:projectId:a1b2%%' }),
}));
vi.mock('@/components/side-panel/ConversationOutputPage', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/features/workflows/pages/turbo/TurboProjectPage', () => ({
  default: ({ projectId }: { projectId: string }) => <h1>Open {projectId}</h1>,
}));
vi.mock(
  '@app/(protected)/[orgSlug]/[brandSlug]/motion/components/MotionProjectView',
  () => ({
    default: ({ projectId }: { projectId: string }) => (
      <h1>Open {projectId}</h1>
    ),
  }),
);
vi.mock(
  '@app/(protected)/[orgSlug]/[brandSlug]/clipper/ClipperWorkspace',
  () => ({
    default: ({ projectId }: { projectId: string }) => (
      <h1>Open {projectId}</h1>
    ),
  }),
);

describe('project pages after an in-app navigation', () => {
  it.each([
    ['Turbo', StudioTurboProjectRoute],
    ['Motion', MotionProjectRoute],
    ['Clipper', StudioClipperProjectRoute],
  ])(
    'opens the requested %s project while the client params are unresolved',
    async (_app, route) => {
      const props: StudioProjectPageProps = {
        params: Promise.resolve({ projectId: 'project-1' }),
      };
      // Called as a function: jsdom cannot render an async server component.
      render(await route(props));

      expect(
        screen.getByRole('heading', { name: 'Open project-1' }),
      ).toBeInTheDocument();
    },
  );
});
