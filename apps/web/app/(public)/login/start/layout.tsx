import AppPageIntlProvider from '@app-i18n/AppPageIntlProvider';
import messages from '@app-i18n/page-scopes/signed-out-start';
import type { LayoutProps } from '@props/layout/layout.props';
import SignedOutShell from '@/features/signed-out-start/SignedOutShell';

export default function SignedOutStartLayout({ children }: LayoutProps) {
  return (
    <AppPageIntlProvider pages={messages}>
      <SignedOutShell>{children}</SignedOutShell>
    </AppPageIntlProvider>
  );
}
