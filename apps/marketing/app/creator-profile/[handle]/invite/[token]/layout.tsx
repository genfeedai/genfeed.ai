import type { LayoutProps } from '@props/layout/layout.props';
import PublicShell from '@ui/shell/PublicShell';

/**
 * A private link keeps a bare frame: no footer, sign-up or profile links, only
 * the drafts and the claim.
 */
export default function InviteLayout({ children }: LayoutProps) {
  return <PublicShell mainClassName="pt-0">{children}</PublicShell>;
}
