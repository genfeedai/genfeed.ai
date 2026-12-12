'use client';

import { AgentMediaArtifactPreview } from '@genfeedai/agent/components/AgentMediaArtifactPreview';

import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import {
  extractThreadAssets,
  type ThreadAsset,
} from '@genfeedai/agent/utils/extract-thread-assets';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
  IngredientCategory,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createLibraryAssetRoute,
} from '@genfeedai/contracts/constants';
import { cn } from '@helpers/formatting/cn/cn.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Card from '@ui/card/Card';
import SaveAsCharacter from '@ui/characters/SaveAsCharacter';
import { Button } from '@ui/primitives/button';
import { Toggle } from '@ui/primitives/toggle';
import {
  Check,
  ExternalLink,
  Image as ImageIcon,
  LayoutGrid,
  Paintbrush,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import { useMemo } from 'react';

type GenerationActionCanvasProps = {
  generationType: 'image' | 'video';
  assetType?: 'image' | 'video';
  /** Current card result (not yet in thread messages). */
  currentResult?: {
    id: string;
    url: string;
  } | null;
  isDisabled?: boolean;
  referenceIds: string[];
  onToggleReference: (asset: ThreadAsset) => void;
  onOpenCanvas?: () => void;
  selectionLabel?: string;
};

type VisualThreadAsset = ThreadAsset & {
  type: 'image' | 'video';
};

function libraryHref(type: 'image' | 'video', id: string): string {
  return createLibraryAssetRoute(
    type === 'video' ? IngredientCategory.VIDEO : IngredientCategory.IMAGE,
    id,
  );
}

/**
 * The Studio Editor owns production polish. It seeds a new project from
 * `?video=`; no Editor route consumes an image, so images get no Editor link.
 */
function editorHref(id: string): string {
  return `${APP_ROUTES.STUDIO.EDITOR}?video=${encodeURIComponent(id)}`;
}

export function GenerationActionCanvas({
  generationType,
  assetType = generationType,
  currentResult,
  isDisabled = false,
  referenceIds,
  onToggleReference,
  onOpenCanvas,
  selectionLabel,
}: GenerationActionCanvasProps): ReactElement | null {
  const translate = useTranslations('agent.generationActionCard.canvas');
  const { href } = useOrgUrl();
  const messages = useAgentChatStore((state) => state.messages);
  const resolvedSelectionLabel =
    selectionLabel ?? translate('generationReference');

  const assets = useMemo(() => {
    const fromThread = extractThreadAssets(messages).filter(
      (asset): asset is VisualThreadAsset => asset.type === assetType,
    );

    if (
      assetType !== generationType ||
      !currentResult?.url ||
      !currentResult.id
    ) {
      return fromThread;
    }

    const alreadyPresent = fromThread.some(
      (asset) =>
        asset.id === currentResult.id || asset.url === currentResult.url,
    );
    if (alreadyPresent) {
      return fromThread.map((asset) =>
        asset.id === currentResult.id || asset.url === currentResult.url
          ? { ...asset, assetId: currentResult.id }
          : asset,
      );
    }

    return [
      {
        id: currentResult.id,
        assetId: currentResult.id,
        messageId: 'current',
        title: translate('latestGeneration'),
        type: generationType,
        url: currentResult.url,
        thumbnailUrl: currentResult.url,
      } satisfies VisualThreadAsset,
      ...fromThread,
    ];
  }, [assetType, currentResult, generationType, messages, translate]);

  if (assets.length === 0) {
    return null;
  }

  return (
    <Card gap={CardGap.SM} padding={CardPadding.SM} variant={CardVariant.INSET}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <LayoutGrid className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-2xs font-semibold uppercase tracking-label text-muted-foreground">
            {translate('title')}
          </span>
          <span className="text-2xs text-muted-foreground/70">
            {translate('assetCount', { count: assets.length })}
          </span>
        </div>
        {onOpenCanvas ? (
          <Button
            type="button"
            variant={ButtonVariant.GHOST}
            size={ButtonSize.XS}
            withWrapper={false}
            onClick={onOpenCanvas}
          >
            <Paintbrush className="size-3.5" />
            {translate('expand')}
          </Button>
        ) : null}
      </div>

      <p className="text-2xs leading-snug text-muted-foreground">
        {translate('instructions', { label: resolvedSelectionLabel })}
      </p>

      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
        {assets.map((asset) => {
          const isSelected = referenceIds.includes(asset.id);

          return (
            <div
              key={asset.id}
              className={cn(
                'group relative overflow-hidden rounded-md border bg-background',
                isSelected
                  ? 'border-primary ring-1 ring-primary/40'
                  : 'border-border',
              )}
            >
              <AgentMediaArtifactPreview
                assets={[
                  {
                    kind: asset.type,
                    url: asset.url,
                    title: asset.title ?? translate('generatedAssetAlt'),
                  },
                ]}
                displayMode="featured"
              />
              <Toggle
                disabled={isDisabled}
                onPressedChange={() => onToggleReference(asset)}
                className="w-full rounded-none border-0 border-t border-border"
                pressed={isSelected}
                size="sm"
                aria-label={
                  isSelected
                    ? translate('removeReferenceAria', {
                        label: resolvedSelectionLabel,
                        title: asset.title ?? translate('assetFallback'),
                      })
                    : translate('useReferenceAria', {
                        label: resolvedSelectionLabel,
                        title: asset.title ?? translate('assetFallback'),
                      })
                }
              >
                {isSelected ? <Check /> : null}
                {resolvedSelectionLabel}
              </Toggle>

              {asset.type === 'image' && asset.assetId ? (
                <SaveAsCharacter assetId={asset.assetId} imageUrl={asset.url} />
              ) : null}
              <div className="flex border-t border-border">
                <Link
                  href={href(libraryHref(asset.type, asset.id))}
                  className="flex flex-1 items-center justify-center gap-0.5 px-1 py-1 text-2xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
                  title={translate('openLibraryTitle')}
                >
                  <ImageIcon className="size-3.5" />
                  {translate('library')}
                </Link>
                {asset.type === 'video' ? (
                  <Link
                    href={href(editorHref(asset.id))}
                    className="flex flex-1 items-center justify-center gap-0.5 border-l border-border px-1 py-1 text-2xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
                    title={translate('openEditorTitle')}
                  >
                    <ExternalLink className="size-3.5" />
                    {translate('editor')}
                  </Link>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      {referenceIds.length > 0 ? (
        <p className="text-2xs text-primary">
          {translate('selectedCount', {
            count: referenceIds.length,
            label: resolvedSelectionLabel,
          })}
        </p>
      ) : null}
    </Card>
  );
}
