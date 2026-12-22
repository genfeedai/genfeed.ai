'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { closeModal, openModal } from '@helpers/ui/modal/modal.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { HookRemixService } from '@services/hook-remix/hook-remix.service';
import { VideosService } from '@services/ingredients/videos.service';
import { useQuery } from '@tanstack/react-query';
import ModalActions from '@ui/modals/actions/ModalActions';
import Modal from '@ui/modals/modal/Modal';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionRow,
  DefinitionTerm,
} from '@ui/primitives/definition-list';
import FormControl from '@ui/primitives/field';
import { SelectField } from '@ui/primitives/select';
import { Slider } from '@ui/primitives/slider';
import { Film, Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ChangeEvent } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ModalHookRemixProps } from '@/props/trends/hook-remix.props';

const HOOK_REMIX_MODAL_ID = 'modal-hook-remix';

const DEFAULT_HOOK_DURATION = 3;
const MIN_HOOK_DURATION = 1;
const MAX_HOOK_DURATION = 10;

function getIngredientOptionLabel(ingredient: IIngredient): string {
  if (
    ingredient.metadata &&
    typeof ingredient.metadata === 'object' &&
    'label' in ingredient.metadata &&
    typeof ingredient.metadata.label === 'string'
  ) {
    return ingredient.metadata.label;
  }

  return ingredient.id;
}

export default function HookRemixModal({
  video,
  isOpen,
  onSubmit,
  onClose,
}: ModalHookRemixProps) {
  const translate = useTranslations('pages.discoveryTrends.hookRemix');
  const { brands, brandId: contextBrandId } = useBrand();

  const [selectedBrandId, setSelectedBrandId] = useState(contextBrandId);
  const [selectedClipId, setSelectedClipId] = useState('');
  const [hookDuration, setHookDuration] = useState(DEFAULT_HOOK_DURATION);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;

  const getVideoIngredientsService = useAuthedService((token: string) =>
    VideosService.getInstance(token),
  );

  const getHookRemixService = useAuthedService((token: string) =>
    HookRemixService.getInstance(token),
  );

  // Fetch video ingredients (CTA clips) for selected brand
  const { data: videoIngredients = [], isLoading: isLoadingClips } = useQuery<
    IIngredient[]
  >({
    enabled: Boolean(isOpen && selectedBrandId),
    queryFn: async () => {
      if (!selectedBrandId) {
        return [];
      }
      const service = await getVideoIngredientsService();
      return service.findAll({ brand: selectedBrandId });
    },
    queryKey: ['hook-remix-trends-clips', selectedBrandId],
  });

  // Open modal when isOpen/openKey changes
  // use-effect-audit: ignore opens the modal in the modal store
  useEffect(() => {
    if (isOpen) {
      openModal(HOOK_REMIX_MODAL_ID);
    }
  }, [isOpen]);

  // Reset form when video changes
  useResetOnChange([contextBrandId], () => {
    setSelectedBrandId(contextBrandId);
    setSelectedClipId('');
    setHookDuration(DEFAULT_HOOK_DURATION);
    setSubmitError(null);
  });

  const handleCancel = useCallback(() => {
    closeModal(HOOK_REMIX_MODAL_ID);
    onCloseRef.current?.();
  }, []);

  const handleModalClosed = useCallback(() => {
    onCloseRef.current?.();
  }, []);

  const handleSubmit = useCallback(async () => {
    if (!video || !selectedBrandId || !selectedClipId) {
      return;
    }

    try {
      setIsSubmitting(true);
      setSubmitError(null);

      const service = await getHookRemixService();
      const result = await service.createHookRemix({
        brandId: selectedBrandId,
        ctaIngredientId: selectedClipId,
        hookDurationSeconds: hookDuration,
        videoId: video.id,
      });

      onSubmitRef.current?.(result.jobId);
      handleCancel();
    } catch (error) {
      logger.error('Failed to create hook remix', { error });
      setSubmitError(getJsonApiErrorMessage(error, translate('createFailed')));
    } finally {
      setIsSubmitting(false);
    }
  }, [
    video,
    selectedBrandId,
    selectedClipId,
    hookDuration,
    getHookRemixService,
    handleCancel,
    translate,
  ]);

  const isFormValid =
    Boolean(selectedBrandId) && Boolean(selectedClipId) && Boolean(video);

  const clipPlaceholder = isLoadingClips
    ? translate('loadingClips')
    : !selectedBrandId
      ? translate('selectBrandFirst')
      : translate('selectCtaClip');

  return (
    <Modal
      id={HOOK_REMIX_MODAL_ID}
      title={translate('title')}
      onClose={handleModalClosed}
    >
      <div className="space-y-4">
        <Alert icon={<Film />} variant="note">
          {translate('description')}
        </Alert>

        {video && (
          <DefinitionList variant="properties">
            <DefinitionRow>
              <DefinitionTerm variant="muted">
                {translate('source')}
              </DefinitionTerm>
              <DefinitionDetail variant="compact">
                {translate('sourceValue', {
                  handle: video.creatorHandle,
                  title: video.title || video.hook || translate('untitled'),
                })}
              </DefinitionDetail>
            </DefinitionRow>
            {video.views ? (
              <DefinitionRow>
                <DefinitionTerm variant="muted">
                  {translate('views')}
                </DefinitionTerm>
                <DefinitionDetail variant="compact">
                  {video.views.toLocaleString()}
                </DefinitionDetail>
              </DefinitionRow>
            ) : null}
          </DefinitionList>
        )}

        <FormControl label={translate('brand')}>
          <SelectField
            name="brandId"
            value={selectedBrandId}
            onChange={(e: ChangeEvent<HTMLSelectElement>) => {
              setSelectedBrandId(e.target.value);
              setSelectedClipId('');
            }}
            isRequired
            isDisabled={isSubmitting}
          >
            <option value="">{translate('selectBrand')}</option>
            {brands.map((brand) => (
              <option key={brand.id} value={brand.id}>
                {brand.label}
              </option>
            ))}
          </SelectField>
        </FormControl>

        <FormControl label={translate('ctaClip')}>
          <SelectField
            name="ctaClipId"
            value={selectedClipId}
            onChange={(e: ChangeEvent<HTMLSelectElement>) =>
              setSelectedClipId(e.target.value)
            }
            isRequired
            isDisabled={isSubmitting || isLoadingClips || !selectedBrandId}
            placeholder={clipPlaceholder}
          >
            <option value="">{clipPlaceholder}</option>
            {videoIngredients.map((ingredient: IIngredient) => (
              <option key={ingredient.id} value={ingredient.id}>
                {getIngredientOptionLabel(ingredient)}
              </option>
            ))}
          </SelectField>
        </FormControl>

        <FormControl
          label={translate('hookDuration', { seconds: hookDuration })}
        >
          <Slider
            min={MIN_HOOK_DURATION}
            max={MAX_HOOK_DURATION}
            step={1}
            value={[hookDuration]}
            onValueChange={([value]) =>
              setHookDuration(value ?? DEFAULT_HOOK_DURATION)
            }
            disabled={isSubmitting}
            className="w-full"
          />
          <div className="flex justify-between text-2xs text-muted-foreground mt-1">
            <span>{translate('seconds', { seconds: MIN_HOOK_DURATION })}</span>
            <span>{translate('seconds', { seconds: MAX_HOOK_DURATION })}</span>
          </div>
        </FormControl>

        {submitError && (
          <Alert size="sm" variant="destructive">
            {submitError}
          </Alert>
        )}

        <ModalActions>
          <Button
            label={translate('cancel')}
            variant={ButtonVariant.GHOST}
            size={ButtonSize.LG}
            onClick={handleCancel}
            isDisabled={isSubmitting}
          />

          <Button
            label={translate('create')}
            variant={ButtonVariant.DEFAULT}
            size={ButtonSize.LG}
            onClick={handleSubmit}
            isLoading={isSubmitting}
            isDisabled={!isFormValid || isSubmitting}
            icon={<Sparkles className="size-3.5" />}
          />
        </ModalActions>
      </div>
    </Modal>
  );
}
