'use client';

import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import {
  IngredientCategory,
  PromptCategory,
  SystemPromptKey,
} from '@genfeedai/contracts';
import { getBrowserTimezone } from '@genfeedai/helpers/formatting/timezone/timezone.helper';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import { Prompt } from '@genfeedai/models/content/prompt.model';
import type { ModalPostSetupTabProps } from '@genfeedai/props/modals/modal.props';
import { PromptsService } from '@genfeedai/services/content/prompts.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import FormDateTimePicker from '@ui/primitives/date-time-picker';
import FormControl from '@ui/primitives/field';
import { InputGroup } from '@ui/primitives/input-group';
import { FormInputGroupInput } from '@ui/primitives/input-group.form';
import { FormTextarea } from '@ui/primitives/textarea.form';

import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { resolvePublishingTimezone } from '@/components/modals/content/batch/batch-platform-sync';
import PostCharacterUsage from '@/components/posts/character-usage/PostCharacterUsage';
import { buildPostCharacterUsageItems } from '@/components/posts/character-usage/post-character-usage.util';
import { useWebsocketPrompt } from '@/hooks/utils/use-websocket-prompt/use-websocket-prompt';
import PostFieldAiButton from './PostFieldAiButton';

/**
 * Left column of the schedule modal: the shared title and caption every
 * channel carries, how long that caption runs on each channel, and when it all
 * goes out.
 */
export default function ModalPostSetupTab({
  form,
  platformConfigs,
  globalScheduledDate,
  setGlobalScheduledDate,
  settings,
  ingredient,
  isLoading,
  getMinDateTime,
}: ModalPostSetupTabProps) {
  const translate = useTranslations('ui.postBatch.setup');
  const isImage = ingredient?.category === IngredientCategory.IMAGE;
  const scheduleTimezone = resolvePublishingTimezone(
    settings?.timezone,
    getBrowserTimezone(),
  );
  const { brandId, credentials } = useBrand();
  const globalLabel = form.watch('globalLabel');
  const globalDescription = form.watch('globalDescription');
  const characterUsageItems = useMemo(
    () =>
      buildPostCharacterUsageItems(
        platformConfigs,
        globalDescription,
        credentials,
      ),
    [credentials, globalDescription, platformConfigs],
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [isGeneratingTitle, setIsGeneratingTitle] = useState(false);
  const notificationsService = NotificationsService.getInstance();

  const getPromptsService = useAuthedService((token) =>
    PromptsService.getInstance(token),
  );

  const listenForPrompt = useWebsocketPrompt<string>({
    errorMessage: 'Failed to generate description. Please try again.',
    onError: () => {
      setIsGenerating(false);
    },
    onSuccess: (result) => {
      setIsGenerating(false);
      form.setValue('globalDescription', result);
      notificationsService.success('Description generated successfully');
    },
    timeoutMessage: 'Generation timed out. Please try again.',
    timeoutMs: 30000,
  });

  const listenForTitle = useWebsocketPrompt<string>({
    errorMessage: 'Failed to generate title. Please try again.',
    onError: () => {
      setIsGeneratingTitle(false);
    },
    onSuccess: (result) => {
      setIsGeneratingTitle(false);
      form.setValue('globalLabel', result.trim());
      notificationsService.success('Title generated successfully');
    },
    timeoutMessage: 'Generation timed out. Please try again.',
    timeoutMs: 30000,
  });

  const handleGenerateTitle = useCallback(async () => {
    const source =
      form.getValues('globalLabel')?.trim() ||
      form.getValues('globalDescription')?.trim() ||
      ingredient?.promptText?.trim();

    if (!source) {
      return notificationsService.error(
        'Add a title or caption first so AI has something to work from',
      );
    }

    setIsGeneratingTitle(true);
    const url = 'POST /prompts';

    try {
      const service = await getPromptsService();
      const promptData: Partial<Prompt> = {
        category: PromptCategory.POST_TITLE_YOUTUBE,
        isSkipEnhancement: false,
        original: source,
        systemPromptKey: SystemPromptKey.YOUTUBE_TITLE,
        useRAG: true,
      };

      if (brandId) {
        promptData.brandId = brandId;
      }

      const prompt = await service.post(new Prompt(promptData));

      logger.info(`${url} success`, { promptId: prompt.id });
      listenForTitle(prompt.id);
    } catch (error) {
      setIsGeneratingTitle(false);
      logger.error(`${url} failed`, error);
      notificationsService.error(
        'Failed to start generation. Please try again.',
      );
    }
  }, [
    form,
    ingredient,
    getPromptsService,
    brandId,
    listenForTitle,
    notificationsService,
  ]);

  const handleGenerateDescription = useCallback(async () => {
    const source =
      form.getValues('globalDescription')?.trim() ||
      ingredient?.promptText?.trim();

    if (!source) {
      return notificationsService.error(
        'Add a caption first or pick an asset with a prompt',
      );
    }

    setIsGenerating(true);
    const url = 'POST /prompts';

    try {
      const service = await getPromptsService();
      const promptData: Partial<Prompt> = {
        category: PromptCategory.POST_CONTENT_TWITTER,
        isSkipEnhancement: false,
        original: source,
        useRAG: true,
      };

      if (brandId) {
        promptData.brandId = brandId;
      }

      const prompt = await service.post(new Prompt(promptData));

      logger.info(`${url} success`, { promptId: prompt.id });
      listenForPrompt(prompt.id);
    } catch (error) {
      setIsGenerating(false);
      logger.error(`${url} failed`, error);
      notificationsService.error(
        'Failed to start generation. Please try again.',
      );
    }
  }, [
    form,
    ingredient,
    getPromptsService,
    brandId,
    listenForPrompt,
    notificationsService,
  ]);

  return (
    <>
      <FormControl
        label={translate('titleLabel')}
        helpText={
          isImage ? translate('titleHelpImage') : translate('titleHelpVideo')
        }
      >
        <InputGroup className="h-9 items-center pr-1 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring [&>*+*]:border-l-0">
          <FormInputGroupInput
            type="text"
            name="globalLabel"
            control={form.control}
            placeholder={translate('titlePlaceholder')}
            isRequired={false}
            isDisabled={isLoading || isGeneratingTitle}
            className="px-3"
          />
          <PostFieldAiButton
            field="title"
            value={globalLabel}
            isDisabled={isLoading}
            isLoading={isGeneratingTitle}
            onClick={handleGenerateTitle}
          />
        </InputGroup>
      </FormControl>

      <FormControl
        label={translate('descriptionLabel')}
        helpText={translate('descriptionHelp')}
      >
        <InputGroup className="relative h-auto flex-col items-stretch focus-within:border-ring focus-within:ring-1 focus-within:ring-ring [&>*+*]:border-l-0">
          <FormTextarea
            name="globalDescription"
            control={form.control}
            placeholder={translate('descriptionPlaceholder')}
            className="h-32 min-h-[8rem] px-3 py-2 pr-11"
            variant="bare"
            isRequired={true}
            isDisabled={isLoading || isGenerating}
          />
          <PostFieldAiButton
            field="caption"
            value={globalDescription}
            isDisabled={isLoading}
            isLoading={isGenerating}
            onClick={handleGenerateDescription}
          />
        </InputGroup>
      </FormControl>

      <PostCharacterUsage
        items={characterUsageItems}
        title={translate('charactersUsed')}
      />

      <FormDateTimePicker
        label={translate('scheduleLabel')}
        value={globalScheduledDate || getMinDateTime()}
        onChange={setGlobalScheduledDate}
        minDate={getMinDateTime()}
        isRequired={true}
        timezone={scheduleTimezone}
        isDisabled={isLoading}
        helpText={translate('scheduleHelp')}
      />
    </>
  );
}
