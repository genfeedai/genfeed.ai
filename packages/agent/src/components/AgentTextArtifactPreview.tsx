'use client';

import { LazySafeMarkdown } from '@genfeedai/agent/components/LazySafeMarkdown';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { AgentContentFormat } from '@genfeedai/contracts/interfaces';
import type { PlatformPreviewAuthor } from '@genfeedai/props/components/platform-preview.props';
import { cn } from '@helpers/formatting/cn/cn.util';
import Card from '@ui/card/Card';
import PlatformPreview, {
  type PlatformPreviewThreadSegment,
} from '@ui/posts/platform-preview/PlatformPreview';
import { resolvePreviewAuthor } from '@ui/posts/platform-preview/preview-author';
import { Button } from '@ui/primitives/button';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionRow,
  DefinitionTerm,
} from '@ui/primitives/definition-list';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from '@ui/primitives/dialog';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import { Clipboard, Expand, Mail } from 'lucide-react';
import { type ReactElement, useState } from 'react';

export interface AgentTextArtifactPreviewData {
  content: string;
  credentialId?: string;
  brandId?: string | null;
  contentFormat?: AgentContentFormat;
  platform?: string;
  preheader?: string;
  subject?: string;
  threadSegments?: string[];
  title?: string;
}

function isNewsletterPreview(data: AgentTextArtifactPreviewData): boolean {
  const platform = data.platform?.trim().toLowerCase();
  return (
    data.contentFormat === 'newsletter' ||
    platform === 'beehiiv' ||
    platform === 'email' ||
    platform === 'newsletter'
  );
}

function buildThreadSegments(
  values: string[] | undefined,
): PlatformPreviewThreadSegment[] | undefined {
  if (!values || values.length <= 1) {
    return undefined;
  }

  return values.map((caption, index) => ({
    caption,
    id: `segment-${index + 1}`,
    label: `Post ${index + 1}`,
  }));
}

function NewsletterPreview({
  data,
  expanded,
  author,
}: {
  data: AgentTextArtifactPreviewData;
  expanded: boolean;
  author?: PlatformPreviewAuthor;
}): ReactElement {
  const subject = data.subject?.trim() || data.title?.trim() || 'Newsletter';

  return (
    <article
      aria-label="Newsletter reader preview"
      className="overflow-hidden rounded-lg bg-card shadow-border"
    >
      <header className="space-y-2 border-b border-border px-4 py-3">
        <Text as="div" variant="eyebrow" className="flex items-center gap-2">
          <Mail className="size-3.5" />
          Newsletter preview
        </Text>
        <h3 className="text-base font-semibold tracking-tight text-foreground">
          {subject}
        </h3>
        <DefinitionList variant="properties">
          <DefinitionRow>
            <DefinitionTerm variant="muted">From</DefinitionTerm>
            <DefinitionDetail variant="compact">
              {author?.name || 'Your publication'}
            </DefinitionDetail>
          </DefinitionRow>
          <DefinitionRow>
            <DefinitionTerm variant="muted">To</DefinitionTerm>
            <DefinitionDetail variant="compact">Subscribers</DefinitionDetail>
          </DefinitionRow>
        </DefinitionList>
        {data.preheader?.trim() ? (
          <p className="text-xs leading-5 text-muted-foreground">
            {data.preheader}
          </p>
        ) : null}
      </header>
      <div
        className={cn(
          'bg-background px-5 py-5',
          expanded ? 'min-h-80' : 'max-h-72 overflow-hidden',
        )}
      >
        <LazySafeMarkdown
          className="max-w-none text-sm leading-7 text-foreground/90"
          content={data.content}
          enhanceStructure
        />
      </div>
    </article>
  );
}

function ArtifactPreviewBody({
  data,
  expanded,
  author,
}: {
  data: AgentTextArtifactPreviewData;
  expanded: boolean;
  author?: PlatformPreviewAuthor;
}): ReactElement {
  if (isNewsletterPreview(data)) {
    return (
      <NewsletterPreview data={data} expanded={expanded} author={author} />
    );
  }

  const threadSegments = buildThreadSegments(data.threadSegments);
  if (data.platform?.trim()) {
    return (
      <PlatformPreview
        target={{
          author,
          caption: threadSegments?.[0]?.caption ?? data.content,
          platform: data.platform,
          threadSegments,
          title: data.title,
        }}
      />
    );
  }

  return (
    <Card as="article" aria-label="Text artifact preview">
      <LazySafeMarkdown
        className="max-w-none text-sm leading-7 text-foreground/90"
        content={data.content}
        enhanceStructure
      />
    </Card>
  );
}

export function AgentTextArtifactPreview({
  data,
  className,
  onCopy,
}: {
  data: AgentTextArtifactPreviewData;
  className?: string;
  onCopy?: (content: string) => void | Promise<void>;
}): ReactElement {
  const brandScope = useBrand();
  const author = resolvePreviewAuthor(brandScope, data);
  const [isOpen, setIsOpen] = useState(false);
  const copyContent = data.threadSegments?.join('\n\n') ?? data.content;
  const previewLabel = isNewsletterPreview(data)
    ? 'newsletter'
    : data.platform?.trim() || 'text';

  return (
    <div className={cn('space-y-2', className)}>
      <ArtifactPreviewBody data={data} expanded author={author} />
      <div className="flex justify-end gap-1">
        {onCopy ? (
          <Button
            ariaLabel={`Copy ${previewLabel} output`}
            icon={<Clipboard className="size-3.5" />}
            label="Copy"
            onClick={() => onCopy(copyContent)}
            size={ButtonSize.XS}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
        ) : null}
        <Button
          ariaLabel={`Expand ${previewLabel} preview`}
          icon={<Expand className="size-3.5" />}
          label="Open preview"
          onClick={() => setIsOpen(true)}
          size={ButtonSize.XS}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        />
      </div>

      <Dialog open={isOpen} onOpenChange={setIsOpen}>
        <DialogPortal>
          <DialogOverlay
            className={
              'bg-black/60 backdrop-blur-[1px]' /* design-system-allow-content-color -- scrim over artifact preview media */
            }
          />
          <DialogContent className="max-w-3xl overflow-hidden border-border-strong bg-popover p-0">
            <DialogHeader className="border-b border-border px-5 py-4">
              <DialogTitle>{data.title || 'Content preview'}</DialogTitle>
              <DialogDescription>
                <MetaLine
                  isInline
                  items={[
                    'Format-aware preview',
                    'content remains editable until publish',
                  ]}
                />
              </DialogDescription>
            </DialogHeader>
            <DialogBody className="p-5">
              <ArtifactPreviewBody data={data} expanded author={author} />
            </DialogBody>
          </DialogContent>
        </DialogPortal>
      </Dialog>
    </div>
  );
}
