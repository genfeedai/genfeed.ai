import { isCharacterCountOnly } from '@ui-constants/platform-char-limit.constant';

('use client');

import {
  ButtonSize,
  ButtonVariant,
  Platform,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { CHANNEL_CAPABILITIES } from '@genfeedai/contracts/api-types/contracts';
import { getPostVisibilityOptions } from '@genfeedai/helpers/content/posts.helper';
import { toConnectedAccount } from '@genfeedai/helpers/publisher/connected-account.helper';
import type { ModalPostSimpleFieldsProps } from '@genfeedai/props/modals/modal.props';
import { getConnectedAccountText } from '@ui/display/connected-account/connected-account.util';
import ModalFormErrors from '@ui/modals/form-errors/ModalFormErrors';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import FormControl from '@ui/primitives/field';
import { FormInput } from '@ui/primitives/input.form';
import { FormSelectField } from '@ui/primitives/select.form';

import { Switch } from '@ui/primitives/switch';
import { Textarea } from '@ui/primitives/textarea';
import { Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import BrandRuleProposals from '@/components/brand-rules/BrandRuleProposals';
import ChannelVideoAlerts from '@/components/channel-video/ChannelVideoAlerts';
import LazyRichTextEditor from '@/components/editors/LazyRichTextEditor';
import ModalPostDestinations from '@/components/modals/content/post/ModalPostDestinations';
import ModalPostMedia from '@/components/modals/content/post/ModalPostMedia';
import ModalPostSelectedChannels from '@/components/modals/content/post/ModalPostSelectedChannels';
import ModalPostSlackTargets from '@/components/modals/content/post/ModalPostSlackTargets';
import PostDraftGenerator from '@/components/modals/content/post/PostDraftGenerator';

/**
 * The composer's one scroll region. The stepper above and the actions below
 * stay put, so Back, Cancel and Publish are always in reach.
 */
function FieldsScrollRegion({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1">
      {children}
    </div>
  );
}

export default function ModalPostSimpleFields({
  form,
  credentials,
  isEditMode,
  isSubmitting,
  selectedPlatform,
  charLimit,
  currentLength,
  isOverLimit,
  isLongPostLikelyRefused,
  isTitleRequired,
  isTitleError,
  composer,
  media,
  onDraftGenerated,
}: ModalPostSimpleFieldsProps) {
  const translateText = useTranslations('ui.modalPostFields');

  const translate = useTranslations('ui.postDraft');
  const composerTranslate = useTranslations('ui.postComposer');
  // The text the model wrote, tied to the channel and format it was written for
  // so a different channel never compares its draft with another's.
  const generatorKey = `${selectedPlatform}-${form.watch('format')}`;
  const [generated, setGenerated] = useState<{
    key: string;
    text: string;
  } | null>(null);
  // The AI draft is one click away, not a prompt bar on top of the editor.
  const [isDraftOpen, setIsDraftOpen] = useState(false);
  const errors = <ModalFormErrors errors={form.formState.errors} />;

  // Step one of the composer: only where the post goes.
  if (composer?.step === 'channels') {
    return (
      <FieldsScrollRegion>
        <div className="space-y-4">
          {errors}
          <ModalPostDestinations
            credentials={composer.credentials}
            selectedCredentialIds={composer.selectedCredentialIds}
            destination={composer.destination}
            isDisabled={isSubmitting}
            onToggleCredential={composer.onToggleCredential}
            onSelectDestination={composer.onSelectDestination}
          />
        </div>
      </FieldsScrollRegion>
    );
  }

  const selectedCredentialIds: readonly string[] = composer
    ? composer.selectedCredentialIds
    : [form.watch('credentialId') ?? ''];
  const videoChannels = (composer?.credentials ?? credentials)
    .filter((account) => selectedCredentialIds.includes(account.id))
    .map((account) => ({
      credentialId: account.id,
      name: getConnectedAccountText(toConnectedAccount(account)).primary,
      platform: account.platform,
    }));

  return (
    <FieldsScrollRegion>
      <div className="space-y-4">
        {errors}

        {composer ? (
          <>
            <ModalPostSelectedChannels
              credentials={composer.credentials}
              selectedCredentialIds={composer.selectedCredentialIds}
              isDisabled={isSubmitting}
              onEdit={composer.onEditChannels}
            />
            <ModalPostSlackTargets
              credentials={composer.credentials}
              selectedCredentialIds={composer.selectedCredentialIds}
              channelIds={composer.channelIds}
              isDisabled={isSubmitting}
              onChannelChange={composer.onChannelChange}
            />
          </>
        ) : null}
        {media ? (
          <>
            <ModalPostMedia {...media} />
            <ChannelVideoAlerts channels={videoChannels} media={media.items} />
          </>
        ) : null}
        {!isEditMode && !composer && (
          <FormControl label={translate('platform')}>
            <FormSelectField
              name="platform"
              control={form.control}
              isDisabled={isSubmitting}
              onChange={() => {
                form.setValue('credentialId', '');
                form.setValue('scheduledDate', '');
                form.setValue(
                  'targetExecutionState',
                  TargetExecutionState.DRAFT,
                );
              }}
            >
              {CHANNEL_CAPABILITIES.map((channel) => (
                <option key={channel.platform} value={channel.platform}>
                  {channel.label}
                </option>
              ))}
            </FormSelectField>
          </FormControl>
        )}
        {!composer && (!isEditMode || !form.watch('credentialId')) && (
          <FormControl
            label={translate('account')}
            error={form.formState.errors.credentialId?.message}
          >
            <FormSelectField
              name="credentialId"
              onChange={(event) => {
                if (!event.target.value) {
                  form.setValue('scheduledDate', '');
                  form.setValue(
                    'targetExecutionState',
                    TargetExecutionState.DRAFT,
                    { shouldValidate: true },
                  );
                }
              }}
              control={form.control}
              isDisabled={isSubmitting}
            >
              <option value="">{translate('noAccount')}</option>
              {credentials.map((account) => (
                <option key={account.id} value={account.id}>
                  {getConnectedAccountText(toConnectedAccount(account)).primary}
                </option>
              ))}
            </FormSelectField>
          </FormControl>
        )}
        <div className="space-y-4">
          <Button
            icon={<Sparkles className="size-4" />}
            isDisabled={isSubmitting}
            label={composerTranslate(
              isDraftOpen ? 'hideDraftWithAi' : 'draftWithAi',
            )}
            onClick={() => setIsDraftOpen((isOpen) => !isOpen)}
            size={ButtonSize.SM}
            type="button"
            variant={ButtonVariant.GHOST}
          />
          {isDraftOpen ? (
            <PostDraftGenerator
              key={`${selectedPlatform}-${form.watch('format')}`}
              platform={form.watch('platform') ?? Platform.TWITTER}
              format={form.watch('format')}
              isDisabled={isSubmitting}
              onGenerate={(description, draft) => {
                setGenerated({ key: generatorKey, text: description });
                form.setValue('description', description, {
                  shouldDirty: true,
                  shouldValidate: true,
                });
                onDraftGenerated?.({
                  platform: form.getValues('platform') ?? Platform.TWITTER,
                  postId: draft.postId,
                });
              }}
            />
          ) : null}

          <div className="space-y-4">
            {selectedPlatform !== Platform.TWITTER && (
              <FormControl
                label={translateText('title')}
                error={
                  isTitleError
                    ? 'Title is required for YouTube'
                    : form.formState.errors.label?.message
                }
              >
                <FormInput
                  name="label"
                  control={form.control}
                  placeholder={
                    isTitleRequired ? 'Enter YouTube video title' : 'Optional'
                  }
                />
              </FormControl>
            )}

            <FormControl
              error={form.formState.errors.description?.message}
              label={
                <div className="flex items-center justify-between w-full gap-2">
                  <span>
                    {selectedPlatform === Platform.TWITTER
                      ? 'Post'
                      : 'Description'}
                  </span>
                  <span
                    className={`text-xs ${isOverLimit ? 'text-destructive' : 'text-foreground/60'}`}
                  >
                    {isCharacterCountOnly(selectedPlatform, currentLength) &&
                    !isOverLimit
                      ? currentLength
                      : `${currentLength} / ${charLimit}`}
                  </span>
                </div>
              }
            >
              {selectedPlatform === Platform.TWITTER ? (
                <Textarea
                  name="description"
                  aria-label={translate('postContent')}
                  value={form.watch('description') || ''}
                  onChange={(event) => {
                    form.setValue('description', event.target.value, {
                      shouldDirty: true,
                      shouldValidate: true,
                    });
                  }}
                  placeholder={translate('tweetPlaceholder')}
                />
              ) : (
                <LazyRichTextEditor
                  value={form.watch('description') || ''}
                  onChange={(value) => {
                    form.setValue('description', value, {
                      shouldDirty: true,
                      shouldValidate: true,
                    });
                  }}
                  placeholder={translateText('enterPostCaption')}
                  minHeight={{ desktop: 300, mobile: 200 }}
                />
              )}
            </FormControl>

            <BrandRuleProposals
              original={generated?.key === generatorKey ? generated.text : null}
              edited={form.watch('description') || ''}
            />

            {isLongPostLikelyRefused ? (
              <Alert role="status" size="sm" variant="warning">
                {composerTranslate('longPostsUnavailable')}
              </Alert>
            ) : null}

            {composer?.hasXTarget ? (
              <div className="space-y-1">
                <Switch
                  aria-label={composerTranslate('splitIntoThread')}
                  label={composerTranslate('splitIntoThread')}
                  isChecked={composer.isThread}
                  isDisabled={isSubmitting}
                  onCheckedChange={composer.onThreadChange}
                />
                <p className="text-xs text-foreground/60">
                  {composer.isThread
                    ? composerTranslate('threadCount', {
                        count: composer.threadItemCount,
                      })
                    : composerTranslate('splitIntoThreadHelp')}
                </p>
                {composer.hasLinkCost ? (
                  <Alert role="status" size="sm" variant="warning">
                    {composerTranslate('linkCostHelp')}
                  </Alert>
                ) : null}
              </div>
            ) : null}

            {form.watch('credentialId') &&
              selectedPlatform === Platform.YOUTUBE && (
                <FormControl
                  label={translateText('visibility')}
                  error={form.formState.errors.visibility?.message}
                >
                  <FormSelectField name="visibility" control={form.control}>
                    {getPostVisibilityOptions().map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </FormSelectField>
                </FormControl>
              )}
          </div>
        </div>
      </div>
    </FieldsScrollRegion>
  );
}
