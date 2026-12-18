import type { ExtensionOutlierMinTier } from '@genfeedai/contracts/interfaces/extension/extension-settings.interface';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { Switch } from '@ui/primitives/switch';
import type { ReactElement } from 'react';
import { useSettingsStore } from '~store/use-settings-store';

const TIER_OPTIONS: { label: string; value: ExtensionOutlierMinTier }[] = [
  { label: 'All', value: 'all' },
  { label: '3x and up', value: 'outlier' },
  { label: '10x and up', value: 'breakout' },
];

export function OutlierScoreSettings({
  isCompact = false,
}: {
  isCompact?: boolean;
}): ReactElement {
  const isShown = useSettingsStore((state) => state.showOutlierScores);
  const setIsShown = useSettingsStore((state) => state.setShowOutlierScores);
  const minTier = useSettingsStore((state) => state.outlierMinTier);
  const setMinTier = useSettingsStore((state) => state.setOutlierMinTier);

  return (
    <section className="min-w-0 space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div>
          <span className="text-sm text-foreground">Show outlier scores</span>
          <p className="text-2xs text-muted-foreground">
            {isCompact ? (
              'YouTube and X use visible views. When X hides views, badges compare likes. Instagram and TikTok use the creator’s handle to look up typical views.'
            ) : (
              <>
                Badge the posts that beat a creator&apos;s typical post, on an X
                profile, a YouTube channel&apos;s Videos tab, an Instagram
                profile&apos;s Reels tab and a TikTok profile. When X hides
                views, badges compare likes. For Instagram and TikTok, Genfeed
                looks up the creator&apos;s typical post by their handle.
              </>
            )}
          </p>
        </div>
        <Switch
          aria-label="Show outlier scores"
          isChecked={isShown}
          onCheckedChange={setIsShown}
        />
      </div>
      <SegmentedControl
        ariaLabel="Show scores for"
        isDisabled={!isShown}
        onValueChange={setMinTier}
        options={TIER_OPTIONS}
        size="sm"
        value={minTier}
      />
    </section>
  );
}
