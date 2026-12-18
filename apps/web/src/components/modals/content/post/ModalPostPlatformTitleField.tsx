'use client';

import type { IPostPlatformConfig } from '@genfeedai/contracts/interfaces';
import FormControl from '@ui/primitives/field';
import { InputGroup, InputGroupInput } from '@ui/primitives/input-group';
import { useTranslations } from 'next-intl';
import PostFieldAiButton from './PostFieldAiButton';

type Props = {
  config: IPostPlatformConfig;
  isEnabled: boolean;
  isLoading: boolean;
  globalLabel: string | undefined;
  generatingTitleFor: string | null;
  updatePlatformConfig: (
    credentialId: string,
    updates: Partial<IPostPlatformConfig>,
  ) => void;
  handleGenerateContent: (
    credentialId: string,
    platform: string,
    field: 'title' | 'description',
  ) => void;
};

export default function ModalPostPlatformTitleField({
  config,
  isEnabled,
  isLoading,
  globalLabel,
  generatingTitleFor,
  updatePlatformConfig,
  handleGenerateContent,
}: Props) {
  const translate = useTranslations('ui.modalPostFields');

  const isGenerating = generatingTitleFor === config.credentialId;

  return (
    <FormControl
      htmlFor={`platform-title-${config.credentialId || config.platform}`}
      label={translate('title')}
    >
      <InputGroup className="h-9 items-center pr-1 [&>*+*]:border-l-0">
        <InputGroupInput
          id={`platform-title-${config.credentialId || config.platform}`}
          className="px-3"
          type="text"
          value={config.label}
          onChange={(event) => {
            if (!isEnabled) {
              return;
            }

            updatePlatformConfig(config.credentialId, {
              label: event.target.value,
            });
          }}
          placeholder={globalLabel || 'Enter title'}
          isDisabled={!isEnabled || isLoading || isGenerating}
        />
        <PostFieldAiButton
          field="title"
          value={config.label}
          isDisabled={!isEnabled || isLoading}
          isLoading={isGenerating}
          onClick={() =>
            handleGenerateContent(config.credentialId, config.platform, 'title')
          }
        />
      </InputGroup>
    </FormControl>
  );
}
