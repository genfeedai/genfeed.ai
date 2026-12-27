'use client';

import {
  useGalleryModal,
  useUploadModal,
} from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { IngredientCategory } from '@genfeedai/contracts';
import { META_DRAFT_MAX_ADS } from '@genfeedai/contracts/constants/meta-draft-ads.constant';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import type { ModalPostMediaKind } from '@genfeedai/props/modals/modal.props';
import { Alert } from '@ui/primitives/alert';
import Field from '@ui/primitives/field';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { useTranslations } from 'next-intl';
import ModalPostMedia from '@/components/modals/content/post/ModalPostMedia';
import {
  MAX_POST_MEDIA_ITEMS,
  mergePostMedia,
} from '@/components/modals/content/post/post-media.helper';
import AdsDraftTextList from '@/features/ads/AdsDraftTextList';
import {
  AD_DRAFT_LIMITS,
  countDraftAds,
} from '@/features/ads/ads-create.helpers';
import type { AdsDraftFieldsProps } from '@/features/ads/props/ads-create.props';

const MEDIA_CATEGORIES: Record<ModalPostMediaKind, IngredientCategory> = {
  image: IngredientCategory.IMAGE,
  video: IngredientCategory.VIDEO,
};

/** What people see: the pictures and videos, the texts and the link. */
export default function AdsDraftContentFields({
  draft,
  errors,
  hasSubmitted,
  onChange,
}: AdsDraftFieldsProps) {
  const translate = useTranslations('pages.adsManager.create');
  const { openGallery } = useGalleryModal();
  const { openUpload } = useUploadModal();
  const total = countDraftAds(draft);

  function addMedia(items: IIngredient[]): void {
    onChange({ media: mergePostMedia(draft.media, items) });
  }

  function errorFor(field: keyof typeof errors): string | undefined {
    const error = errors[field];
    return error && translate(`invalid.${error}`);
  }

  return (
    <>
      <ModalPostMedia
        isDisabled={draft.media.length >= MAX_POST_MEDIA_ITEMS}
        items={draft.media}
        onPickFromLibrary={(kind) =>
          openGallery({
            category: MEDIA_CATEGORIES[kind],
            maxSelectableItems: MAX_POST_MEDIA_ITEMS - draft.media.length,
            onSelect: (items) => addMedia(items as IIngredient[]),
          })
        }
        onRemove={(id) =>
          onChange({ media: draft.media.filter((item) => item.id !== id) })
        }
        onUpload={(kind) =>
          openUpload({
            category: MEDIA_CATEGORIES[kind],
            isMultiple: true,
            onComplete: (uploaded) =>
              addMedia(
                uploaded.filter(
                  (item): item is IIngredient =>
                    'category' in item &&
                    item.category === MEDIA_CATEGORIES[kind],
                ),
              ),
          })
        }
        requirementHint={errorFor('media') ?? translate('mediaHelp')}
      />
      <Field
        error={errorFor('name')}
        helpText={translate('nameHelp')}
        htmlFor="ads-create-name"
        isRequired
        label={translate('name')}
      >
        <Input
          id="ads-create-name"
          maxLength={AD_DRAFT_LIMITS.name}
          onChange={(event) => onChange({ name: event.target.value })}
          value={draft.name}
        />
      </Field>
      <AdsDraftTextList
        field="headlines"
        hasSubmitted={hasSubmitted}
        onChange={(headlines) => onChange({ headlines })}
        values={draft.headlines}
      />
      <AdsDraftTextList
        field="bodies"
        hasSubmitted={hasSubmitted}
        onChange={(bodies) => onChange({ bodies })}
        values={draft.bodies}
      />
      <Field
        error={errorFor('linkUrl')}
        htmlFor="ads-create-link"
        isRequired
        label={translate('linkUrl')}
      >
        <Input
          id="ads-create-link"
          maxLength={AD_DRAFT_LIMITS.linkUrl}
          onChange={(event) => onChange({ linkUrl: event.target.value })}
          placeholder={translate('linkPlaceholder')}
          type="url"
          value={draft.linkUrl}
        />
      </Field>
      {total > META_DRAFT_MAX_ADS ? (
        <Alert variant="destructive">
          {translate('invalid.tooMany', {
            count: total,
            maximum: META_DRAFT_MAX_ADS,
          })}
        </Alert>
      ) : total > 1 ? (
        <InlineMessage tone="muted">
          {translate('makes', { count: total })}
        </InlineMessage>
      ) : null}
    </>
  );
}
