// @vitest-environment jsdom
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import IngredientAudioTile from './IngredientAudioTile';

vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) =>
    `${namespace}.${key}`,
}));

vi.mock('@genfeedai/hooks/media/use-authorized-media-preview', () => ({
  useAuthorizedMediaPreview: () => null,
}));

vi.mock('@ui/media-player/MediaPlayer', () => ({
  default: ({ title }: { title?: string }) => <p>{title}</p>,
}));

vi.mock('./IngredientTileFrame', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

describe('IngredientAudioTile', () => {
  it.each([
    ['Morning theme', 'Morning theme'],
    [undefined, 'ui.assetLabel.untitled'],
  ])('titles a clip labelled %s as %s', (metadataLabel, title) => {
    render(
      <IngredientAudioTile
        ingredient={
          {
            category: IngredientCategory.MUSIC,
            id: 'music-1',
            metadataLabel,
            status: IngredientStatus.GENERATED,
          } as IIngredient
        }
      />,
    );

    expect(screen.getByText(title)).toBeInTheDocument();
  });
});
