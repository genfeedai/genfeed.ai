import { MemberRole } from '@genfeedai/contracts';
import { render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import commonMessages from '../../../../../../../messages/en/common.json';
import messages from '../../../../../../../messages/en/ui.json';
import OrganizationPromptEnhancementCard from './organization-prompt-enhancement-card';

const viewer = vi.hoisted(() => ({
  hasNoAssignedBrand: false,
  role: undefined as unknown,
}));

vi.mock('@/hooks/auth/use-user-role/use-user-role', () => ({
  useUserRole: () => viewer.role,
}));
vi.mock(
  '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand',
  () => ({ useHasNoAssignedBrand: () => viewer.hasNoAssignedBrand }),
);
vi.mock('@hooks/data/generation/use-generation-harness-settings', () => ({
  useGenerationHarnessSettings: () => ({
    error: null,
    isLoading: false,
    isSaving: false,
    refresh: vi.fn(),
    save: vi.fn(),
    settings: {
      brandEnabled: null,
      isEnabled: true,
      organizationEnabled: true,
      source: 'organization',
    },
  }),
}));

describe('OrganizationPromptEnhancementCard', () => {
  it.each([
    [MemberRole.OWNER, true],
    [MemberRole.ADMIN, true],
    [MemberRole.CREATOR, false],
  ])('lets a %s change the workspace value: %s', (role, canChange) => {
    viewer.role = role;
    render(
      <NextIntlClientProvider locale="en" messages={{ ui: messages }}>
        <OrganizationPromptEnhancementCard />
      </NextIntlClientProvider>,
    );

    const off = within(
      screen.getByRole('group', { name: 'Organization prompt enhancement' }),
    ).getByRole('button', { name: 'Off' });
    expect(off.hasAttribute('disabled')).toBe(!canChange);
  });

  it('tells a member without a brand whom to ask instead of loading', () => {
    viewer.role = MemberRole.CREATOR;
    viewer.hasNoAssignedBrand = true;
    render(
      <NextIntlClientProvider
        locale="en"
        messages={{ common: commonMessages, ui: messages }}
      >
        <OrganizationPromptEnhancementCard />
      </NextIntlClientProvider>,
    );

    screen.getByText('No brand is assigned to you');
    expect(screen.queryByRole('group')).toBeNull();
  });
});
