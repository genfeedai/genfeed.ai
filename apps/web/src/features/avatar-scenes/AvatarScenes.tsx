'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { IBrandAgentConfig } from '@genfeedai/contracts/interfaces/organization/brand.interface';
import { IngredientsService } from '@genfeedai/services/content/ingredients.service';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { BrandsService } from '@services/social/brands.service';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import {
  Popover,
  PopoverPanelContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import Link from 'next/link';
import { useState } from 'react';
import LibraryPickerOverlay from '@/features/library-remix/LibraryPickerOverlay';
import LibrarySourcePreview, {
  getLibrarySourceLabel,
} from '@/features/library-remix/LibrarySourcePreview';
import { readRelationshipId } from '@/features/library-remix/library-remix-reference';
import { resolveStudioAssetUrl } from '@/features/studio/playground/utils/studio-playground-asset';
import { buildStudioPromptEntryHref } from '@/features/studio/playground/utils/studio-prompt-entry';

interface AvatarScenesProps {
  brandId: string;
  presenter: string;
  scenes: IBrandAgentConfig['avatarScenes'];
  selected?: string;
  isDisabled?: boolean;
  onSelect?: (url?: string) => void;
  onRefresh?: () => unknown;
  playgroundHref?: string;
}

export default function AvatarScenes(props: AvatarScenesProps) {
  const [open, setOpen] = useState(false);
  if (!props.onSelect) return <SceneList {...props} />;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
          isDisabled={props.isDisabled}
          label="Change scene"
        />
      </PopoverTrigger>
      <PopoverPanelContent className="max-h-[65vh] w-80 overflow-y-auto">
        <SceneList
          {...props}
          onSelect={(url) => {
            props.onSelect?.(url);
            setOpen(false);
          }}
        />
      </PopoverPanelContent>
    </Popover>
  );
}

function SceneList({
  brandId,
  presenter,
  scenes,
  selected,
  onSelect,
  onRefresh,
  playgroundHref,
}: AvatarScenesProps) {
  const { refreshBrands } = useBrand();
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const getService = useAuthedService((token: string) =>
    BrandsService.getInstance(token),
  );
  const ids = (scenes ?? [])
    .filter((scene) => scene.presenter === presenter)
    .map((scene) => scene.ingredientId);
  const query = useAuthedQuery({
    isReady: ids.length > 0,
    queryKey: ['avatar-scenes', brandId, presenter, ids],
    service: (token: string) => IngredientsService.getInstance(token),
    queryFn: async (service, signal) => {
      // The batch endpoint returns at most 50 ingredients per request.
      const pages = await Promise.all(
        Array.from({ length: Math.ceil(ids.length / 50) }, (_, i) =>
          service.findByIds(ids.slice(i * 50, i * 50 + 50), signal),
        ),
      );
      return pages
        .flat()
        .filter(
          (image) =>
            (image.brandId ?? readRelationshipId(image.brand)) === brandId &&
            !image.isDeleted,
        );
    },
  });
  async function change(ingredientId: string, action: 'add' | 'remove') {
    if (saving) return;
    setPicking(false);
    setSaving(true);
    setFailed(false);
    try {
      const service = await getService();
      await service.updateAgentConfig(brandId, {
        avatarSceneChange: { action, presenter, ingredientId },
      });
      await refreshBrands();
      await onRefresh?.();
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium">Presenter scenes</p>
      {onSelect ? (
        <Button
          label="Original portrait"
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          onClick={() => onSelect()}
        />
      ) : null}
      {failed || query.isError ? (
        <InlineMessage tone="error">
          Could not update scenes. Please try again.
        </InlineMessage>
      ) : null}
      {!ids.length ? (
        <InlineMessage tone="muted">
          Add a generated or uploaded portrait from the Library.
        </InlineMessage>
      ) : null}
      {ids.length && query.isLoading ? <p>Loading scenes…</p> : null}
      <div className="grid grid-cols-2 gap-2">
        {ids.map((id) => {
          const image = query.data?.find((item) => item.id === id);
          const url = image && resolveStudioAssetUrl(image);
          if (!image && query.isLoading) return null;
          return (
            <div key={id} className="flex min-w-0 flex-col gap-1">
              {image ? <LibrarySourcePreview record={image} /> : null}
              <Button
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
                isDisabled={saving || Boolean(onSelect && !url)}
                label={
                  onSelect
                    ? image && url
                      ? selected === url
                        ? 'Selected'
                        : getLibrarySourceLabel(image)
                      : 'Unavailable'
                    : 'Remove scene'
                }
                onClick={() =>
                  onSelect ? onSelect(url) : void change(id, 'remove')
                }
              />
            </div>
          );
        })}
      </div>
      <Button
        size={ButtonSize.SM}
        variant={ButtonVariant.SECONDARY}
        isDisabled={saving}
        label={picking ? 'Cancel' : 'Add from Library'}
        onClick={() => setPicking(!picking)}
      />
      {picking ? (
        <LibraryPickerOverlay
          brandId={brandId}
          imagesOnly
          onSelect={(ref) => {
            if (ref.kind === 'ingredient') void change(ref.recordId, 'add');
          }}
        />
      ) : null}
      {playgroundHref ? (
        <>
          <Button asChild size={ButtonSize.SM} variant={ButtonVariant.GHOST}>
            <Link
              href={
                !query.data?.[0]
                  ? buildStudioPromptEntryHref(playgroundHref, {
                      type: 'image',
                      text: 'Create a front-facing presenter portrait in a new setting. Use the attached presenter reference and preserve the face.',
                    })
                  : playgroundHref +
                    '?editImage=' +
                    encodeURIComponent(query.data[0].id)
              }
            >
              Generate scene in Studio
            </Link>
          </Button>
          <InlineMessage tone="muted">
            Attach a presenter reference for the first scene. Studio uses a
            saved portrait for later edits. Add the finished image from the
            Library.
          </InlineMessage>
        </>
      ) : null}
    </div>
  );
}
