'use client';

import { CardPadding, CardVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import Card from '@ui/card/Card';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Pre } from '@ui/primitives/pre';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { Code, FileText, Monitor, Moon, Smartphone, Sun } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type {
  NewsletterEmailPreviewDialogProps,
  NewsletterPreviewFormat,
  NewsletterPreviewTheme,
  NewsletterPreviewViewport,
} from '@/features/newsletter/props/newsletter.props';

const HTML_OPEN_TAG_PATTERN = /<html\b([^>]*)>/i;
const THEME_ATTR_PATTERN = /\s+data-gf-theme\s*=\s*(?:"[^"]*"|'[^']*')/gi;

/**
 * Set `data-gf-theme="light"|"dark"` on the rendered email's `<html>` element
 * so the in-app preview switches light/dark cleanly regardless of the host OS
 * color scheme.
 */
export function applyEmailPreviewTheme(
  html: string,
  theme: NewsletterPreviewTheme,
): string {
  if (HTML_OPEN_TAG_PATTERN.test(html)) {
    return html.replace(HTML_OPEN_TAG_PATTERN, (_match, attrs: string) => {
      const cleaned = attrs.replace(THEME_ATTR_PATTERN, '');
      return `<html${cleaned} data-gf-theme="${theme}">`;
    });
  }
  return `<!doctype html><html lang="en" data-gf-theme="${theme}"><body>${html}</body></html>`;
}

/**
 * In-app newsletter email preview (#9725): switches between desktop and mobile
 * widths, light and dark color schemes, and the HTML vs plain-text parts.
 */
export default function NewsletterEmailPreviewDialog({
  isDirty = false,
  onClose,
  preview,
}: NewsletterEmailPreviewDialogProps) {
  const translate = useTranslations('pages.publishing.newsletter.send');
  const [format, setFormat] = useState<NewsletterPreviewFormat>('html');
  const [viewport, setViewport] =
    useState<NewsletterPreviewViewport>('desktop');
  const [theme, setTheme] = useState<NewsletterPreviewTheme>('light');

  const themedHtml = applyEmailPreviewTheme(preview.html, theme);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{preview.subject}</DialogTitle>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SegmentedControl<NewsletterPreviewFormat>
              ariaLabel={translate('previewFormatLabel')}
              onValueChange={setFormat}
              options={[
                {
                  icon: <Code className="size-3.5" />,
                  label: translate('previewHtml'),
                  value: 'html',
                },
                {
                  icon: <FileText className="size-3.5" />,
                  label: translate('previewPlainText'),
                  value: 'text',
                },
              ]}
              value={format}
            />
            {format === 'html' ? (
              <div className="flex flex-wrap items-center gap-2">
                <SegmentedControl<NewsletterPreviewViewport>
                  ariaLabel={translate('previewViewportLabel')}
                  onValueChange={setViewport}
                  options={[
                    {
                      icon: <Monitor className="size-3.5" />,
                      label: translate('previewDesktop'),
                      value: 'desktop',
                    },
                    {
                      icon: <Smartphone className="size-3.5" />,
                      label: translate('previewMobile'),
                      value: 'mobile',
                    },
                  ]}
                  value={viewport}
                />
                <SegmentedControl<NewsletterPreviewTheme>
                  ariaLabel={translate('previewThemeLabel')}
                  onValueChange={setTheme}
                  options={[
                    {
                      icon: <Sun className="size-3.5" />,
                      label: translate('previewLight'),
                      value: 'light',
                    },
                    {
                      icon: <Moon className="size-3.5" />,
                      label: translate('previewDark'),
                      value: 'dark',
                    },
                  ]}
                  value={theme}
                />
              </div>
            ) : null}
          </div>

          {isDirty ? (
            <InlineMessage tone="muted">
              {translate('previewUnsavedNotice')}
            </InlineMessage>
          ) : null}

          {format === 'html' ? (
            <Card padding={CardPadding.SM} variant={CardVariant.INSET}>
              <iframe
                className={cn(
                  'mx-auto h-[70dvh] rounded-md border border-border transition-[width] duration-200',
                  viewport === 'mobile' ? 'w-[375px] max-w-full' : 'w-full',
                  theme === 'dark'
                    ? 'bg-black' /* design-system-allow-content-color -- dark email preview canvas */
                    : 'bg-white' /* design-system-allow-content-color -- light email preview canvas */,
                )}
                data-preview-theme={theme}
                data-preview-viewport={viewport}
                sandbox=""
                srcDoc={themedHtml}
                title={translate('previewTitle')}
              />
            </Card>
          ) : (
            <Pre
              className="h-[70dvh] overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-muted/30 p-4 font-mono text-sm leading-relaxed text-foreground"
              data-testid="newsletter-preview-plain-text"
            >
              {preview.text}
            </Pre>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
