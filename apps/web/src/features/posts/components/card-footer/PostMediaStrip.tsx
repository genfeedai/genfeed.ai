'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';

interface PostMediaStripProps {
  media: IIngredient[];
  onChange: (media: IIngredient[]) => void;
  isDisabled?: boolean;
  /** Opens the tile's media at full size. */
  onOpen?: (index: number) => void;
}

function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length) {
    return items;
  }
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(Math.min(to, next.length), 0, moved);
  return next;
}

/**
 * The attached media of a post in the order it publishes: click a tile to
 * open it, drag it to reorder it, or use the arrows and remove button on it.
 */
export default function PostMediaStrip({
  media,
  onChange,
  isDisabled = false,
  onOpen,
}: PostMediaStripProps) {
  const translate = useTranslations('ui.postCardFooter');
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  const endDrag = () => {
    setDraggedIndex(null);
    setOverIndex(null);
  };

  return (
    <ul
      aria-label={translate('mediaStrip')}
      className="flex flex-wrap gap-2 px-3 pt-3"
    >
      {media.map((item, index) => (
        <li
          key={item.id}
          className={cn(
            'group relative size-20 overflow-hidden rounded-md border border-border bg-tertiary',
            !isDisabled && 'cursor-grab',
            draggedIndex === index && 'opacity-50',
            overIndex === index &&
              draggedIndex !== index &&
              'ring-2 ring-primary',
          )}
          draggable={!isDisabled}
          onDragStart={(event) => {
            event.dataTransfer.effectAllowed = 'move';
            setDraggedIndex(index);
          }}
          onDragOver={(event) => {
            if (draggedIndex === null) return;
            event.preventDefault();
            setOverIndex(index);
          }}
          onDrop={(event) => {
            event.preventDefault();
            if (draggedIndex !== null) {
              onChange(moveItem(media, draggedIndex, index));
            }
            endDrag();
          }}
          onDragEnd={endDrag}
        >
          <IngredientThumbnail
            alt={translate('mediaItem', { position: index + 1 })}
            className="object-cover"
            ingredient={item}
            sizes="80px"
          />

          {onOpen ? (
            <Button
              ariaLabel={translate('openMedia', { position: index + 1 })}
              className="absolute inset-0 size-full"
              onClick={() => onOpen(index)}
              variant={ButtonVariant.UNSTYLED}
              withWrapper={false}
            />
          ) : null}

          <Badge
            className="absolute bottom-0.5 left-0.5"
            size="sm"
            value={index + 1}
            variant="overlay"
          />

          {!isDisabled && (
            <div className="absolute inset-x-0 top-0 flex items-start justify-between p-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
              <div className="flex">
                <Button
                  ariaLabel={translate('moveEarlier', { position: index + 1 })}
                  icon={<ChevronLeft className="size-3.5" />}
                  isDisabled={index === 0}
                  onClick={() => onChange(moveItem(media, index, index - 1))}
                  size={ButtonSize.MICRO}
                  variant={ButtonVariant.OVERLAY}
                  withWrapper={false}
                />
                <Button
                  ariaLabel={translate('moveLater', { position: index + 1 })}
                  icon={<ChevronRight className="size-3.5" />}
                  isDisabled={index === media.length - 1}
                  onClick={() => onChange(moveItem(media, index, index + 1))}
                  size={ButtonSize.MICRO}
                  variant={ButtonVariant.OVERLAY}
                  withWrapper={false}
                />
              </div>
              <Button
                ariaLabel={translate('removeMedia', { position: index + 1 })}
                icon={<X className="size-3.5" />}
                onClick={() =>
                  onChange(media.filter((entry) => entry.id !== item.id))
                }
                size={ButtonSize.MICRO}
                variant={ButtonVariant.OVERLAY}
                withWrapper={false}
              />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
