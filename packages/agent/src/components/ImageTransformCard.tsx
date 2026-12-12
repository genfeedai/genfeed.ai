import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import { CardGap, CardVariant } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { ImageIcon, Maximize2, Sparkles } from 'lucide-react';
import Image from 'next/image';
import type { ReactElement } from 'react';

interface ImageTransformCardProps {
  action: AgentUiActionOf<'image_transform_card'>;
}

export function ImageTransformCard({
  action,
}: ImageTransformCardProps): ReactElement {
  const previewUrl = action.images?.[0];

  return (
    <Card className="my-2" gap={CardGap.NONE} variant={CardVariant.BORDERED}>
      <div className="flex items-center gap-2 mb-3">
        <ImageIcon className="size-5 text-muted-foreground" />
        <h3 className="font-semibold text-sm">
          {action.title || 'Image Transform'}
        </h3>
      </div>
      {action.description && (
        <p className="text-xs text-muted-foreground mb-3">
          {action.description}
        </p>
      )}
      {previewUrl && (
        <div className="rounded overflow-hidden mb-3 bg-muted">
          <Image
            src={previewUrl}
            alt="Transform preview"
            width={640}
            height={360}
            className="h-auto max-h-48 w-full object-contain"
          />
        </div>
      )}
      {action.ctas && action.ctas.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {action.ctas.map((cta) => (
            <a
              key={cta.label}
              href={cta.href}
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-primary/10  text-primary  hover:bg-primary/10 transition-colors"
            >
              {cta.label.toLowerCase().includes('upscale') ? (
                <Maximize2 className="size-3.5" />
              ) : (
                <Sparkles className="size-3.5" />
              )}
              {cta.label}
            </a>
          ))}
        </div>
      )}
    </Card>
  );
}
