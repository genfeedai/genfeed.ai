'use client';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardVariant,
} from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { Input } from '@ui/primitives/input';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { Camera } from 'lucide-react';
import { useRef } from 'react';
import { PHOTO_MAX_BYTES, PHOTO_TYPES } from './christmas-format';
import { flowCopy } from './film-flow-copy';

/** A chosen photo and the address its preview is shown from. */
export interface FilmPhoto {
  file: File;
  url: string;
}

export interface FilmPhotoFieldProps {
  locale: MarketingLocale;
  /** Who the photo shows. */
  name: string;
  photo: FilmPhoto | undefined;
  onChange: (photo: FilmPhoto) => void;
  onReject: (reason: 'file_size' | 'file_type') => void;
}

export function FilmPhotoField({
  locale,
  name,
  photo,
  onChange,
  onReject,
}: FilmPhotoFieldProps) {
  const t = flowCopy(locale);
  const input = useRef<HTMLInputElement>(null);
  function choose(file: File | undefined) {
    // A cancelled picker keeps the photo that is there.
    if (!file) return;
    if (file.size > PHOTO_MAX_BYTES) return onReject('file_size');
    if (!PHOTO_TYPES.some((type) => type === file.type))
      return onReject('file_type');
    if (photo) URL.revokeObjectURL(photo.url);
    onChange({ file, url: URL.createObjectURL(file) });
  }
  return (
    <Card gap={CardGap.LG} isCentered variant={CardVariant.BORDERED}>
      <p className="font-medium">{name}</p>
      {photo && (
        // biome-ignore lint/performance/noImgElement: blob preview
        <img
          alt={name}
          className="mx-auto max-h-72 rounded-lg object-contain"
          src={photo.url}
        />
      )}
      <Button
        ariaLabel={`${t(photo ? 'changePhoto' : 'choosePhoto')}: ${name}`}
        className="min-h-11"
        icon={<Camera className="size-5" />}
        size={ButtonSize.LG}
        textTransform="none"
        type="button"
        variant={ButtonVariant.SECONDARY}
        onClick={() => input.current?.click()}
      >
        {t(photo ? 'changePhoto' : 'choosePhoto')}
      </Button>
      <Input
        accept={PHOTO_TYPES.join(',')}
        aria-label={name}
        className="sr-only"
        inputRef={input}
        tabIndex={-1}
        type="file"
        onChange={(e) => {
          choose(e.target.files?.[0]);
          // The same file can be chosen again after a removal.
          e.target.value = '';
        }}
      />
    </Card>
  );
}
