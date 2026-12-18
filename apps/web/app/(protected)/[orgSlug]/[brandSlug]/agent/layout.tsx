import AppPageIntlProvider from '@app-i18n/AppPageIntlProvider';
import messages from '@app-i18n/page-scopes/agent';
import type { LayoutProps } from '@props/layout/layout.props';
import BrandAgentLayoutHost from './BrandAgentLayoutHost';

export default function BrandAgentLayout({ children }: LayoutProps) {
  return (
    <AppPageIntlProvider pages={messages}>
      <BrandAgentLayoutHost>{children}</BrandAgentLayoutHost>
    </AppPageIntlProvider>
  );
}
