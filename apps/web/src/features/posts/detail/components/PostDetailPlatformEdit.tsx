'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { plainTextToHtml } from '@helpers/security/sanitize-html.helper';
import { stripHtmlToPlainText } from '@helpers/security/strip-html.helper';
import { Button } from '@ui/primitives/button';
import { Input } from '@ui/primitives/input';
import { Textarea } from '@ui/primitives/textarea';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { PostDetailPlatformEditProps } from '@/props/components/post-detail-sidebar.props';

/**
 * Edits a published post on the network it went out on. The network copy
 * changes first and Genfeed stores the same text only once the network
 * confirmed it, so a refusal leaves both as they were.
 */
export default function PostDetailPlatformEdit({
  description,
  hasTitle,
  isTextEditable,
  label,
  platformLabel,
  onSave,
}: PostDetailPlatformEditProps) {
  const translate = useTranslations('pages.posts.detail.platformEdit');
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [textDraft, setTextDraft] = useState('');
  const [titleDraft, setTitleDraft] = useState('');

  const storedText = stripHtmlToPlainText(description);
  const isDirty =
    textDraft.trim() !== storedText.trim() ||
    (hasTitle && titleDraft.trim() !== label.trim());
  const canSave = isDirty && textDraft.trim().length > 0 && !isSaving;

  const open = () => {
    setTextDraft(storedText);
    setTitleDraft(label);
    setIsEditing(true);
  };

  const save = async () => {
    const changes: { description?: string; label?: string } = {};
    if (textDraft.trim() !== storedText.trim()) {
      changes.description = plainTextToHtml(textDraft.trim());
    }
    if (hasTitle && titleDraft.trim() !== label.trim()) {
      changes.label = titleDraft.trim();
    }
    setIsSaving(true);
    try {
      if (await onSave(changes)) {
        setIsEditing(false);
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section
      aria-label={translate('ariaLabel')}
      className="space-y-3"
      data-testid="post-detail-platform-edit"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-medium text-muted-foreground">
            {translate('title', { platform: platformLabel })}
          </h2>
          <p className="text-xs text-muted-foreground">
            {isTextEditable
              ? translate('hint')
              : translate('videoLocked', { platform: platformLabel })}
          </p>
        </div>
        {isEditing || !isTextEditable ? null : (
          <Button
            label={translate('edit')}
            onClick={open}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          />
        )}
      </div>
      {isEditing ? (
        <div className="space-y-3">
          {hasTitle ? (
            <Input
              aria-label={translate('titleLabel')}
              onChange={(event) => setTitleDraft(event.target.value)}
              value={titleDraft}
            />
          ) : null}
          <Textarea
            aria-label={translate('textLabel')}
            onChange={(event) => setTextDraft(event.target.value)}
            rows={8}
            value={textDraft}
          />
          <div className="flex gap-2">
            <Button
              isDisabled={!canSave}
              isLoading={isSaving}
              label={translate('save', { platform: platformLabel })}
              onClick={() => void save()}
              size={ButtonSize.SM}
              variant={ButtonVariant.DEFAULT}
            />
            <Button
              isDisabled={isSaving}
              label={translate('cancel')}
              onClick={() => setIsEditing(false)}
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
            />
          </div>
        </div>
      ) : null}
    </section>
  );
}
