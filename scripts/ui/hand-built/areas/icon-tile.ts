import type { HandBuiltArea } from '../core';
import { classUtilities, finding, SHARED_PACKAGE, walkJsx } from '../jsx';

/**
 * A tinted square or circle around an icon or initial is `CardIcon`
 * (`@ui/card/icon/CardIcon`) with `tone`, `size` and `shape`. `className`
 * carries layout only.
 *
 * An `overflow-hidden` box is a media thumbnail, not an icon tile.
 */
const FLEX = ['flex', 'inline-flex'];
const TILE_BACKGROUND =
  /^bg-(primary\/\d+|tertiary|foreground\/5|muted|destructive\/\d+|warning\/\d+|success\/\d+|info\/\d+)$/;
const SQUARE_SIZE = /^size-\d+$/;
const ROUNDED = /^rounded(-|$)/;
const HEIGHT_PATTERN = /^h-\d+$/;

function isSquare(utilities: string[]): boolean {
  if (utilities.some((utility) => SQUARE_SIZE.test(utility))) {
    return true;
  }
  return utilities.some(
    (utility) =>
      HEIGHT_PATTERN.test(utility) &&
      utilities.includes(`w-${utility.slice('h-'.length)}`),
  );
}

const area: HandBuiltArea = {
  id: 'icon-tile',
  scan: (source) => {
    if (SHARED_PACKAGE.test(source.file)) {
      return [];
    }
    const findings: ReturnType<HandBuiltArea['scan']> = [];
    walkJsx(source, (tag, _children, constants) => {
      const utilities = [...classUtilities(source, tag, constants)];
      const isTile =
        utilities.some((utility) => FLEX.includes(utility)) &&
        utilities.includes('items-center') &&
        utilities.includes('justify-center') &&
        !utilities.includes('overflow-hidden') &&
        isSquare(utilities) &&
        utilities.some((utility) => ROUNDED.test(utility)) &&
        utilities.some((utility) => TILE_BACKGROUND.test(utility));
      if (isTile) {
        findings.push(
          ...finding(
            source,
            tag,
            'icon-tile-hand-built',
            'Icon tile by hand. Use CardIcon with tone, size and shape.',
          ),
        );
      }
    });
    return findings;
  },
};

export default area;
