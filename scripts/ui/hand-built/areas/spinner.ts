import type { HandBuiltArea } from '../core';
import { scanRestyle } from '../restyle';

/**
 * `Spinner` (`@ui/primitives/spinner`) owns its size and colour: callers pick
 * `size` and `tone`, or use `Loading` for a centred or labelled loading state.
 * `className` carries layout only.
 */
const area: HandBuiltArea = {
  id: 'spinner',
  scan: (source) =>
    scanRestyle(source, {
      component: 'Spinner',
      importPaths: [
        '@ui/primitives/spinner',
        '@genfeedai/ui/primitives/spinner',
      ],
      isDefaultExport: true,
      isSizeOwned: true,
      rule: 'spinner-restyle',
    }),
};

export default area;
