'use client';

import { createElement, lazy, Suspense, type SVGProps } from 'react';

type BrandIconProps = SVGProps<SVGSVGElement>;

/**
 * The raster logos weigh about 100 kB. Loading them with the model picker put
 * that weight on every route that shows one (Agent, Playground), before the
 * page could paint. They now load the first time one is drawn; until then an
 * empty svg holds the same box, so nothing shifts.
 */
const RASTER_ICONS = {
  AntigravityIcon: lazy(() =>
    import('./model-provider-raster-icons').then((icons) => ({
      default: icons.AntigravityIcon,
    })),
  ),
  ArgilIcon: lazy(() =>
    import('./model-provider-raster-icons').then((icons) => ({
      default: icons.ArgilIcon,
    })),
  ),
  CrunIcon: lazy(() =>
    import('./model-provider-raster-icons').then((icons) => ({
      default: icons.CrunIcon,
    })),
  ),
  HeygenIcon: lazy(() =>
    import('./model-provider-raster-icons').then((icons) => ({
      default: icons.HeygenIcon,
    })),
  ),
  LeonardoIcon: lazy(() =>
    import('./model-provider-raster-icons').then((icons) => ({
      default: icons.LeonardoIcon,
    })),
  ),
  VoyagerIcon: lazy(() =>
    import('./model-provider-raster-icons').then((icons) => ({
      default: icons.VoyagerIcon,
    })),
  ),
  WanIcon: lazy(() =>
    import('./model-provider-raster-icons').then((icons) => ({
      default: icons.WanIcon,
    })),
  ),
};

function RasterBrandIcon({
  name,
  ...props
}: BrandIconProps & { name: keyof typeof RASTER_ICONS }) {
  return createElement(
    Suspense,
    {
      fallback: createElement('svg', {
        'aria-hidden': true,
        focusable: false,
        ...props,
      }),
    },
    createElement(RASTER_ICONS[name], props),
  );
}

export function AntigravityIcon(props: BrandIconProps) {
  return createElement(RasterBrandIcon, { ...props, name: 'AntigravityIcon' });
}

export function ArgilIcon(props: BrandIconProps) {
  return createElement(RasterBrandIcon, { ...props, name: 'ArgilIcon' });
}

export function CrunIcon(props: BrandIconProps) {
  return createElement(RasterBrandIcon, { ...props, name: 'CrunIcon' });
}

export function HeygenIcon(props: BrandIconProps) {
  return createElement(RasterBrandIcon, { ...props, name: 'HeygenIcon' });
}

export function LeonardoIcon(props: BrandIconProps) {
  return createElement(RasterBrandIcon, { ...props, name: 'LeonardoIcon' });
}

export function VoyagerIcon(props: BrandIconProps) {
  return createElement(RasterBrandIcon, { ...props, name: 'VoyagerIcon' });
}

export function WanIcon(props: BrandIconProps) {
  return createElement(RasterBrandIcon, { ...props, name: 'WanIcon' });
}
