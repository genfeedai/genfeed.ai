import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CreatorNetworkStack, {
  MAX_STACKED_NETWORKS,
} from './CreatorNetworkStack';

const networks = (...platforms: string[]) =>
  platforms.map((platform) => ({
    platform,
    url: `https://example.com/${platform}`,
  }));

describe('CreatorNetworkStack', () => {
  it('names the account and every network for a screen reader', () => {
    render(
      <CreatorNetworkStack
        handle="shayla"
        networks={networks('twitter', 'linkedin')}
      />,
    );

    expect(screen.getByText('@shayla on X, LinkedIn')).toBeTruthy();
    expect(screen.queryByText(/^\+\d/)).toBeNull();
  });

  it(`stacks up to ${MAX_STACKED_NETWORKS} networks with no +N`, () => {
    const { container } = render(
      <CreatorNetworkStack
        handle="shayla"
        networks={networks('twitter', 'linkedin', 'instagram')}
      />,
    );

    expect(container.querySelectorAll('[style*="z-index"]')).toHaveLength(3);
    expect(screen.queryByText(/^\+\d/)).toBeNull();
  });

  it('shows two pictures and a +N past three networks', () => {
    const { container } = render(
      <CreatorNetworkStack
        handle="shayla"
        networks={networks('twitter', 'linkedin', 'instagram', 'threads')}
      />,
    );

    expect(container.querySelectorAll('[style*="z-index"]')).toHaveLength(2);
    expect(screen.getByText('+2')).toBeTruthy();
  });

  it('puts the first network on top so every logo shows', () => {
    const { container } = render(
      <CreatorNetworkStack
        handle="shayla"
        networks={networks('twitter', 'linkedin')}
      />,
    );

    const layers = Array.from(
      container.querySelectorAll<HTMLElement>('[style*="z-index"]'),
    ).map((layer) => Number(layer.style.zIndex));
    expect(layers).toEqual([2, 1]);
  });

  it('cuts the badge out in the colour of the surface behind it', () => {
    const { container, rerender } = render(
      <CreatorNetworkStack handle="a" networks={networks('twitter')} />,
    );
    const root = () => container.firstElementChild as HTMLElement;

    expect(root().style.getPropertyValue('--avatar-gap')).toContain('0.55');

    rerender(
      <CreatorNetworkStack
        handle="a"
        networks={networks('twitter')}
        surface="card"
      />,
    );
    expect(root().style.getPropertyValue('--avatar-gap')).toContain('--card');
  });
});
