import { InlineMessage } from '@ui/primitives/inline-message';
import type { ReactElement } from 'react';
import { AutoFillToggle } from '~components/settings/AutoFillToggle';
import { BrandSelector } from '~components/settings/BrandSelector';
import { ConnectedAccounts } from '~components/settings/ConnectedAccounts';
import { LocalFallbackSettings } from '~components/settings/LocalFallbackSettings';
import { OrganizationSelector } from '~components/settings/OrganizationSelector';
import { OutlierScoreSettings } from '~components/settings/OutlierScoreSettings';
import { PublicationRecordingSettings } from '~components/settings/PublicationRecordingSettings';
import { ThemeSelector } from '~components/settings/ThemeSelector';
import { useSettingsStore } from '~store/use-settings-store';

export function SettingsPanel(): ReactElement {
  const isPreferencesLoaded = useSettingsStore((state) => state.isLoaded);

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold text-foreground">Settings</h2>
      </div>

      <div className="space-y-4 p-4">
        <section>
          <h3 className="mb-2 text-xs font-medium uppercase tracking-label text-muted-foreground">
            Account and workspace
          </h3>
          <OrganizationSelector />
        </section>
        <section>
          <h3 className="mb-2 text-xs font-medium uppercase tracking-label text-muted-foreground">
            Active Brand
          </h3>
          <BrandSelector />
        </section>

        <section>
          <h3 className="mb-2 text-xs font-medium uppercase tracking-label text-muted-foreground">
            Connected Accounts
          </h3>
          <ConnectedAccounts />
        </section>

        <section>
          <h3 className="mb-2 text-xs font-medium uppercase tracking-label text-muted-foreground">
            Preferences
          </h3>
          {isPreferencesLoaded ? (
            <div className="space-y-3">
              <ThemeSelector />
              <AutoFillToggle />
              <OutlierScoreSettings />
              <PublicationRecordingSettings />
              <LocalFallbackSettings />
            </div>
          ) : (
            <InlineMessage size="xs" tone="muted">
              Loading preferences…
            </InlineMessage>
          )}
        </section>
      </div>
    </div>
  );
}
