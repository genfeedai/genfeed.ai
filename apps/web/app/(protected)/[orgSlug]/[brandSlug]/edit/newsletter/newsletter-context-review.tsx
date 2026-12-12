import { CardGap, CardPadding, CardVariant } from '@genfeedai/contracts';
import { formatNewsletterStatusLabel } from '@helpers/content/newsletters.helper';
import type { Newsletter } from '@models/content/newsletter.model';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { EmptyState } from '@ui/primitives/empty-state';
import type { Props } from '@/features/studio/props/newsletter-context-review.props';

export default function NewsletterContextReview({ contextPreview }: Props) {
  return (
    <Card gap={CardGap.LG} padding={CardPadding.LG}>
      <div>
        <h2 className="text-lg font-semibold">Context review</h2>
        <p className="text-sm text-muted-foreground">
          Inspect the memory stack behind the current draft before approving or
          publishing it.
        </p>
      </div>

      {contextPreview ? (
        <div className="space-y-4">
          <Card variant={CardVariant.INSET} padding={CardPadding.SM}>
            <div className="text-sm font-medium text-foreground">
              Selected continuity issues
            </div>
            <div className="divide-y divide-border">
              {contextPreview.selectedContext.length > 0 ? (
                contextPreview.selectedContext.map((item) => (
                  <div key={item.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-sm font-medium text-foreground">
                        {item.label}
                      </div>
                      <Badge status={item.status}>
                        {formatNewsletterStatusLabel(
                          item.status as Newsletter['status'],
                        )}
                      </Badge>
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {item.topic}
                    </div>
                    {item.summary ? (
                      <div className="mt-2 text-xs text-muted-foreground">
                        {item.summary}
                      </div>
                    ) : null}
                  </div>
                ))
              ) : (
                <div className="text-sm text-muted-foreground">
                  No prior issues were attached to this draft.
                </div>
              )}
            </div>
          </Card>

          <Card variant={CardVariant.INSET} padding={CardPadding.SM}>
            <div className="text-sm font-medium text-foreground">
              Context sources
            </div>
            <div className="divide-y divide-border">
              {contextPreview.contextSources.length > 0 ? (
                contextPreview.contextSources.slice(0, 5).map((source) => (
                  <div
                    key={`${source.label}-${source.url ?? 'internal'}`}
                    className="py-3 first:pt-0 last:pb-0"
                  >
                    <div className="text-sm font-medium text-foreground">
                      {source.label}
                    </div>
                    {source.summary ? (
                      <div className="mt-1 text-xs text-muted-foreground">
                        {source.summary}
                      </div>
                    ) : null}
                  </div>
                ))
              ) : (
                <div className="text-sm text-muted-foreground">
                  No context summaries were attached.
                </div>
              )}
            </div>
          </Card>
        </div>
      ) : (
        <EmptyState title="Generate or select a newsletter to inspect the memory context used during drafting." />
      )}
    </Card>
  );
}
