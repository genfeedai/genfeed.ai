import { Platform } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import { Form } from '@ui/primitives/form';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { Textarea } from '@ui/primitives/textarea';
import {
  isCharacterCountOnly,
  resolvePlatformCharLimit,
} from '@ui-constants/platform-char-limit.constant';
import { Globe } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { AnnouncementComposeFormProps as Props } from '@/features/admin/props/announcements.props';

export default function AnnouncementComposeForm({
  form,
  isSubmitting,
  tweetCharCount,
  tweetOverLimit,
  onFieldChange,
  onSubmit,
}: Props) {
  const translate = useTranslations('pages.adminPlatform.announcements');

  return (
    <Form spacing="section" className="max-w-2xl" onSubmit={onSubmit}>
      <div className="flex flex-col gap-2">
        <Label htmlFor="announcement-body" className="text-foreground">
          {translate('compose.body')}{' '}
          <span className="text-muted-foreground">*</span>
        </Label>
        <Textarea
          id="announcement-body"
          className="min-h-[160px]"
          placeholder={translate('compose.bodyPlaceholder')}
          value={form.body}
          onChange={(e) => onFieldChange('body', e.target.value)}
          disabled={isSubmitting}
          required
        />
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="announcement-tweet" className="text-foreground">
          {translate('compose.tweetText')}{' '}
          <span className="text-foreground/50">
            {translate('compose.tweetHint')}
          </span>
        </Label>
        <div className="relative">
          <Textarea
            id="announcement-tweet"
            className="min-h-[100px]"
            placeholder={translate('compose.tweetPlaceholder')}
            value={form.tweetText}
            onChange={(e) => onFieldChange('tweetText', e.target.value)}
            disabled={isSubmitting}
          />
          <InlineMessage
            as="span"
            className="absolute bottom-2 right-3 tabular-nums"
            role="none"
            size="xs"
            tone={tweetOverLimit ? 'error' : 'muted'}
          >
            {isCharacterCountOnly(Platform.TWITTER, tweetCharCount)
              ? tweetCharCount
              : `${tweetCharCount}/${resolvePlatformCharLimit(Platform.TWITTER)}`}
          </InlineMessage>
        </div>
      </div>

      {/* Channels */}
      <div className="flex flex-col gap-3">
        <span className="text-sm font-medium text-foreground">
          {translate('compose.channels')}{' '}
          <span className="text-muted-foreground">*</span>
        </span>

        <span className="flex items-center gap-3 cursor-pointer select-none">
          <Checkbox
            checked={form.discordEnabled}
            onCheckedChange={(checked) =>
              onFieldChange('discordEnabled', checked === true)
            }
            disabled={isSubmitting}
            aria-label={translate('compose.publishToDiscord')}
          />
          <span className="text-sm text-foreground">
            {translate('channels.discord')}
          </span>
        </span>

        {form.discordEnabled && (
          <div className="ml-7 flex flex-col gap-2">
            <Label
              htmlFor="discord-channel-id"
              className="text-xs text-foreground/60 font-normal"
            >
              {translate('compose.discordChannelId')}{' '}
              <span className="text-muted-foreground">*</span>
            </Label>
            <Input
              id="discord-channel-id"
              type="text"
              className="w-full max-w-xs"
              placeholder={translate('compose.discordChannelPlaceholder')}
              value={form.discordChannelId}
              onChange={(e) =>
                onFieldChange('discordChannelId', e.target.value)
              }
              disabled={isSubmitting}
              required={form.discordEnabled}
            />
          </div>
        )}

        <span className="flex items-center gap-3 cursor-pointer select-none">
          <Checkbox
            checked={form.twitterEnabled}
            onCheckedChange={(checked) =>
              onFieldChange('twitterEnabled', checked === true)
            }
            disabled={isSubmitting}
            aria-label={translate('compose.publishToTwitter')}
          />
          <span className="text-sm text-foreground">
            {translate('channels.twitter')}
          </span>
        </span>
      </div>

      {/* Submit */}
      <Button
        type="submit"
        isDisabled={isSubmitting || tweetOverLimit}
        className="flex items-center gap-2"
      >
        <Globe className="size-4" />
        {isSubmitting
          ? translate('compose.publishing')
          : translate('compose.publish')}
      </Button>
    </Form>
  );
}
