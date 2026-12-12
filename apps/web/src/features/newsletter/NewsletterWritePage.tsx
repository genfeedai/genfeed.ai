'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { NewslettersService } from '@services/content/newsletters.service';
import { useQueryClient } from '@tanstack/react-query';
import Container from '@ui/layout/container/Container';
import { Button } from '@ui/primitives/button';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { Textarea } from '@ui/primitives/textarea';
import { PenLine } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

export default function NewsletterWritePage() {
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
      setError(
        'Could not save this issue. Your draft is still here. Try again.',
      );
      setIsSaving(false);
    }
  }

  return (
    <Container label="Write" icon={PenLine}>
      <form
        className="mx-auto flex w-full max-w-3xl flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <p className="text-sm text-muted-foreground">
          Save a draft to preview, approve, schedule or send it to this brand’s
          subscribers.
        </p>
        <div className="space-y-2">
          <Label htmlFor="newsletter-subject">Subject</Label>
          <Input
            id="newsletter-subject"
            value={subject}
            maxLength={200}
            required
            isDisabled={isSaving}
            onChange={(event) => setSubject(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="newsletter-body">Body</Label>
          <Textarea
            id="newsletter-body"
            value={content}
            rows={18}
            disabled={isSaving}
            onChange={(event) => setContent(event.target.value)}
          />
        </div>
        {error ? <p role="alert">{error}</p> : null}
        <Button
          type="submit"
          label="Save draft"
          isLoading={isSaving}
          isDisabled={!brandId || !subject.trim() || isSaving}
        />
      </form>
    </Container>
  );
}
