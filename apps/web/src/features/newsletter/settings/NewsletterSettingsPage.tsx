'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { NEWSLETTER_PAID_PRICE_MAX_CREDITS } from '@genfeedai/contracts/constants';
import { ErrorHandler } from '@genfeedai/utils/error/error-handler.util';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useDraft } from '@hooks/utils/use-draft/use-draft';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useQueryClient } from '@tanstack/react-query';
import Container from '@ui/layout/container/Container';
import { Button } from '@ui/primitives/button';
import { Form } from '@ui/primitives/form';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { Switch } from '@ui/primitives/switch';
import { Textarea } from '@ui/primitives/textarea';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { Settings2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  NEWSLETTER_QUERY_KEY,
  useNewsletterService,
  useNewsletterSettings,
} from '@/features/newsletter/hooks/use-newsletter-module';
import NewsletterBrandGate from '@/features/newsletter/NewsletterBrandGate';
import type { NewsletterSettingsForm } from '@/features/newsletter/props/newsletter.props';

const EMPTY_FORM: NewsletterSettingsForm = {
  footerText: '',
  isAttributionEnabled: true,
  isWelcomeEnabled: false,
  paidPriceCredits: '',
  postalAddress: '',
  replyTo: '',
  senderName: '',
  welcomeBody: '',
  welcomeSubject: '',
};

function toSettingsForm(
  saved: NonNullable<ReturnType<typeof useNewsletterSettings>['data']>,
): NewsletterSettingsForm {
  return {
    footerText: saved.footerText ?? '',
    isAttributionEnabled: saved.isAttributionEnabled,
    isWelcomeEnabled: saved.isWelcomeEnabled,
    paidPriceCredits:
      saved.paidPriceCredits === null ? '' : String(saved.paidPriceCredits),
    postalAddress: saved.postalAddress ?? '',
    replyTo: saved.replyTo ?? '',
    senderName: saved.senderName ?? '',
    welcomeBody: saved.welcomeBody ?? '',
    welcomeSubject: saved.welcomeSubject ?? '',
  };
}

function orNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/**
 * Sending settings for one brand (#9723). The brand logo, banner and colors
 * come from the brand kit; email goes out from the shared Genfeed domain with
 * the sender name set here.
 */
export default function NewsletterSettingsPage() {
  const translate = useTranslations('pages.publishing.newsletter.settings');
  const { brandId } = useCollectionScope();
  const queryClient = useQueryClient();
  const getService = useNewsletterService();
  const settings = useNewsletterSettings(brandId);
  // The form loads the saved settings once for a brand; later reads never
  // rewrite what is being typed.
  const [form, setForm] = useDraft<NewsletterSettingsForm>(
    settings.data ? toSettingsForm(settings.data) : EMPTY_FORM,
    settings.data && brandId ? brandId : null,
  );
  const [isSaving, setIsSaving] = useState(false);
  const isMissingPostalAddress = Boolean(
    settings.data && !form.postalAddress.trim(),
  );

  function update(patch: Partial<NewsletterSettingsForm>): void {
    setForm((current) => ({ ...current, ...patch }));
  }

  async function save(): Promise<void> {
    if (!brandId || isSaving) return;
    const price = form.paidPriceCredits.trim();
    const paidPriceCredits = price ? Number(price) : null;
    if (
      paidPriceCredits !== null &&
      !(
        Number.isInteger(paidPriceCredits) &&
        paidPriceCredits > 0 &&
        paidPriceCredits <= NEWSLETTER_PAID_PRICE_MAX_CREDITS
      )
    ) {
      NotificationsService.getInstance().error(
        translate('priceInvalid', {
          max: NEWSLETTER_PAID_PRICE_MAX_CREDITS.toLocaleString('en-US'),
        }),
      );
      return;
    }
    setIsSaving(true);
    try {
      const service = await getService();
      if (!service) throw new Error('Newsletter service unavailable');
      await service.updateSettings(brandId, {
        footerText: orNull(form.footerText),
        isAttributionEnabled: form.isAttributionEnabled,
        isWelcomeEnabled: form.isWelcomeEnabled,
        paidPriceCredits,
        postalAddress: orNull(form.postalAddress),
        replyTo: orNull(form.replyTo),
        senderName: orNull(form.senderName),
        welcomeBody: orNull(form.welcomeBody),
        welcomeSubject: orNull(form.welcomeSubject),
      });
      await queryClient.invalidateQueries({
        queryKey: [NEWSLETTER_QUERY_KEY, 'settings', brandId],
      });
      NotificationsService.getInstance().success(translate('saved'));
    } catch (error) {
      logger.error('Newsletter settings save failed', error);
      const details = ErrorHandler.extractErrorDetails(error);
      const message =
        details.status !== undefined &&
        details.status >= 400 &&
        details.status < 500 &&
        details.message.trim()
          ? details.message.trim()
          : translate('saveFailed');
      NotificationsService.getInstance().error(message);
    } finally {
      setIsSaving(false);
    }
  }

  if (!brandId) {
    return (
      <Container icon={Settings2} label={translate('title')}>
        <NewsletterBrandGate title={translate('title')} />
      </Container>
    );
  }

  return (
    <Container
      icon={Settings2}
      label={translate('title')}
      titleVisibility="sr-only"
    >
      <Form
        spacing="none"
        className="max-w-2xl"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="flex flex-col gap-10">
          <SettingsSection title={translate('sender')}>
            <SettingsRow
              description={translate('senderNameHelp')}
              htmlFor="newsletter-sender-name"
              label={translate('senderName')}
            >
              <Input
                id="newsletter-sender-name"
                maxLength={80}
                value={form.senderName}
                onChange={(event) => update({ senderName: event.target.value })}
              />
            </SettingsRow>
            <SettingsRow
              description={translate('replyToHelp')}
              htmlFor="newsletter-reply-to"
              label={translate('replyTo')}
            >
              <Input
                id="newsletter-reply-to"
                type="email"
                value={form.replyTo}
                onChange={(event) => update({ replyTo: event.target.value })}
              />
            </SettingsRow>
            <p className="text-sm text-muted-foreground">
              {translate('domainNote')}
            </p>
          </SettingsSection>

          <SettingsSection title={translate('footer')}>
            {isMissingPostalAddress ? (
              <InlineMessage tone="muted">
                {translate('postalAddressRequired')}
              </InlineMessage>
            ) : null}
            <SettingsRow
              isStacked
              description={translate('postalAddressHelp')}
              htmlFor="newsletter-postal-address"
              label={translate('postalAddress')}
            >
              <Textarea
                id="newsletter-postal-address"
                required
                rows={2}
                value={form.postalAddress}
                onChange={(event) =>
                  update({ postalAddress: event.target.value })
                }
              />
            </SettingsRow>
            <SettingsRow
              isStacked
              htmlFor="newsletter-footer-text"
              label={translate('footerText')}
            >
              <Textarea
                id="newsletter-footer-text"
                rows={3}
                value={form.footerText}
                onChange={(event) => update({ footerText: event.target.value })}
              />
            </SettingsRow>
            <Switch
              description={translate('attributionHelp')}
              isChecked={form.isAttributionEnabled}
              label={translate('attribution')}
              onCheckedChange={(checked) =>
                update({ isAttributionEnabled: checked })
              }
            />
          </SettingsSection>

          <SettingsSection title={translate('welcome')}>
            <Switch
              description={translate('welcomeHelp')}
              isChecked={form.isWelcomeEnabled}
              label={translate('welcomeEnabled')}
              onCheckedChange={(checked) =>
                update({ isWelcomeEnabled: checked })
              }
            />
            {form.isWelcomeEnabled ? (
              <>
                <SettingsRow
                  htmlFor="newsletter-welcome-subject"
                  label={translate('welcomeSubject')}
                >
                  <Input
                    id="newsletter-welcome-subject"
                    maxLength={200}
                    value={form.welcomeSubject}
                    onChange={(event) =>
                      update({ welcomeSubject: event.target.value })
                    }
                  />
                </SettingsRow>
                <SettingsRow
                  isStacked
                  description={translate('welcomeBodyHelp')}
                  htmlFor="newsletter-welcome-body"
                  label={translate('welcomeBody')}
                >
                  <Textarea
                    id="newsletter-welcome-body"
                    rows={6}
                    value={form.welcomeBody}
                    onChange={(event) =>
                      update({ welcomeBody: event.target.value })
                    }
                  />
                </SettingsRow>
              </>
            ) : null}
          </SettingsSection>

          <SettingsSection title={translate('paid')}>
            <SettingsRow
              description={translate('paidPriceHelp')}
              htmlFor="newsletter-paid-price"
              label={translate('paidPrice')}
            >
              <Input
                id="newsletter-paid-price"
                inputMode="numeric"
                max={NEWSLETTER_PAID_PRICE_MAX_CREDITS}
                min={1}
                type="number"
                value={form.paidPriceCredits}
                onChange={(event) =>
                  update({ paidPriceCredits: event.target.value })
                }
              />
            </SettingsRow>
          </SettingsSection>

          <div>
            <Button
              isDisabled={!settings.data}
              isLoading={isSaving}
              label={translate('save')}
              type="submit"
              variant={ButtonVariant.DEFAULT}
            />
          </div>
        </div>
      </Form>
    </Container>
  );
}
