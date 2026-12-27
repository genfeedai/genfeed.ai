'use client';

import { useOptionalUser } from '@genfeedai/contexts/user/user-context/user-context';
import { MemberRole } from '@genfeedai/contracts';
import { useBillingAccount } from '@genfeedai/hooks/data/use-billing-account/use-billing-account';
import type { BuyerOnlyProps } from '@genfeedai/props/ui/buyer-only.props';
import { Text } from '@ui/typography/text';
import { useTranslations } from 'next-intl';

/**
 * Wraps anything that leads to a payment. Owners, admins and whoever
 * administers billing get it; everyone else reads who can do it, so nobody
 * clicks into a refusal. The API checks the same rule.
 */
export default function BuyerOnly({ children, fallback }: BuyerOnlyProps) {
  const memberRole = useOptionalUser()?.memberRole;

  // Undefined while the role loads: keep the button, so it never flickers.
  if (
    memberRole === undefined ||
    memberRole === MemberRole.OWNER ||
    memberRole === MemberRole.ADMIN
  ) {
    return children;
  }

  return <BillingRoleOnly fallback={fallback}>{children}</BillingRoleOnly>;
}

/** Only a member without an owner or admin role needs the billing account. */
function BillingRoleOnly({ children, fallback }: BuyerOnlyProps) {
  const translate = useTranslations('ui.buyerOnly');
  const { account, error, isLoading } = useBillingAccount();

  if (isLoading) {
    return null;
  }
  // A failed lookup refuses nobody: the API decides when they pay.
  if (account?.capabilities.canCheckout || (error && !account)) {
    return children;
  }

  return (
    fallback ?? (
      <Text color="muted" size="sm">
        {translate('askOwner')}
      </Text>
    )
  );
}
