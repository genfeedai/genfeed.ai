import { MemberRole } from '@genfeedai/contracts';
import { render, screen } from '@testing-library/react';
import BuyerOnly from '@ui/billing/buyer-only/BuyerOnly';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ui from '../../../../../../apps/web/messages/en/ui.json';

const state = vi.hoisted(() => ({
  account: null as { capabilities: { canCheckout: boolean } } | null,
  error: null as Error | null,
  isLoading: false,
  memberRole: undefined as string | null | undefined,
}));

vi.mock('@genfeedai/contexts/user/user-context/user-context', () => ({
  useOptionalUser: () => ({ memberRole: state.memberRole }),
}));
vi.mock(
  '@genfeedai/hooks/data/use-billing-account/use-billing-account',
  () => ({
    useBillingAccount: () => ({
      account: state.account,
      error: state.error,
      isLoading: state.isLoading,
    }),
  }),
);

const renderTranslated = (content: ReactElement) =>
  render(
    <NextIntlClientProvider locale="en" messages={{ ui }}>
      {content}
    </NextIntlClientProvider>,
  );

const show = () => {
  renderTranslated(
    <BuyerOnly>
      <a href="/credits">Buy credits</a>
    </BuyerOnly>,
  );
  return screen.queryByRole('link', { name: 'Buy credits' });
};

describe('BuyerOnly', () => {
  beforeEach(() => {
    state.account = null;
    state.error = null;
    state.isLoading = false;
    state.memberRole = undefined;
  });

  it.each([MemberRole.OWNER, MemberRole.ADMIN])(
    'shows an %s the button',
    (role) => {
      state.memberRole = role;

      expect(show()).toBeInTheDocument();
    },
  );

  it('keeps the button while the role loads', () => {
    expect(show()).toBeInTheDocument();
  });

  it('shows a member who administers billing the button', () => {
    state.memberRole = MemberRole.CREATOR;
    state.account = { capabilities: { canCheckout: true } };

    expect(show()).toBeInTheDocument();
  });

  it('tells another member who can do it', () => {
    state.memberRole = MemberRole.CREATOR;
    state.account = { capabilities: { canCheckout: false } };

    expect(show()).toBeNull();
    expect(screen.getByText(ui.buyerOnly.askOwner)).toBeInTheDocument();
  });

  it('refuses nobody while the billing account loads', () => {
    state.memberRole = MemberRole.CREATOR;
    state.isLoading = true;

    expect(show()).toBeNull();
    expect(screen.queryByText(ui.buyerOnly.askOwner)).toBeNull();
  });

  it('keeps the button when the billing account cannot be read', () => {
    state.memberRole = MemberRole.CREATOR;
    state.error = new Error('Unavailable');

    expect(show()).toBeInTheDocument();
  });

  it('shows the given text instead of the sentence', () => {
    state.memberRole = MemberRole.CREATOR;
    renderTranslated(<BuyerOnly fallback="Ask an owner">Top up</BuyerOnly>);

    expect(screen.getByText('Ask an owner')).toBeInTheDocument();
  });
});
