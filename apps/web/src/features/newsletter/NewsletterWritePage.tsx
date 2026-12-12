'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { NewslettersService } from '@services/content/newsletters.service';
import { useQueryClient } from '@tanstack/react-query';
import Container from '@ui/layout/container/Container';
import { Button } from '@ui/primitives/button';
import Field from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { Textarea } from '@ui/primitives/textarea';
import { PenLine } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

export default function NewsletterWritePage() {
  const translate = useTranslations('pages.publishing.newsletter.module');
  const { brandId } = useCollectionScope();
  const { href } = useOrgUrl();
  const router = useRouter();
  const queryClient = useQueryClient();
  const getService = useAuthedService((token: string) =>
    NewslettersService.getInstance(token),
  );
  const [subject, setSubject] = useState('');
  const [content, setContent] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!brandId || !subject.trim() || isSaving) return;
    setIsSaving(true);
    setError(null);
    try {
      const service = await getService();
      const issue = await service.post({
        label: subject.trim(),
        topic: subject.trim(),
        content,
        status: 'draft',
      });
      await queryClient.invalidateQueries({ queryKey: ['newsletter-issues'] });
      router.push(href(`${APP_ROUTES.NEWSLETTER.ISSUES}/${issue.id}`));
    } catch {
      setError(translate('saveError'));
      setIsSaving(false);
    }
  }

  return (
    <Container label={translate('write')} icon={PenLine}>
      <Form
        className="mx-auto w-full max-w-3xl"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <p className="text-sm text-muted-foreground">
          {translate('writeDescription')}
        </p>
        <Field htmlFor="newsletter-subject" label={translate('subject')}>
          <Input
            id="newsletter-subject"
            value={subject}
            maxLength={200}
            required
            isDisabled={isSaving}
            onChange={(event) => setSubject(event.target.value)}
          />
        </Field>
        <Field htmlFor="newsletter-body" label={translate('body')}>
          <Textarea
            id="newsletter-body"
            value={content}
            rows={18}
            disabled={isSaving}
            onChange={(event) => setContent(event.target.value)}
          />
        </Field>
        {error ? <InlineMessage tone="error">{error}</InlineMessage> : null}
        <Button
          type="submit"
          label={translate('save')}
          isLoading={isSaving}
          isDisabled={!brandId || !subject.trim() || isSaving}
        />
      </Form>
    </Container>
  );
}
