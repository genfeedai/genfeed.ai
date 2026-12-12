import type { HandBuiltArea } from '../core';
import {
  classUtilities,
  finding,
  SHARED_PACKAGE,
  tagNameOf,
  walkJsx,
} from '../jsx';

/** Links and buttons styled in capitals are controls, not labels. */
const CONTROL_TAG = /^(a|button|Link|Button|[A-Za-z]*Trigger)$/;

/**
 * The small uppercase label above a block or value is
 * `Text variant="eyebrow"` from `@ui/typography/text` (`size="2xs" | "xs"`,
 * `color` for the tone, `as` for the element, so headings stay headings).
 * Uppercase with tracking on one element is a hand-built copy of it.
 */
const area: HandBuiltArea = {
  id: 'eyebrow',
  scan: (source) => {
    if (SHARED_PACKAGE.test(source.file)) {
      return [];
    }
    const findings: ReturnType<HandBuiltArea['scan']> = [];
    walkJsx(source, (tag, _children, constants) => {
      if (CONTROL_TAG.test(tagNameOf(source, tag))) {
        return;
      }
      const utilities = classUtilities(source, tag, constants);
      if (
        utilities.has('uppercase') &&
        (utilities.has('tracking-label') || utilities.has('tracking-wide'))
      ) {
        findings.push(
          ...finding(
            source,
            tag,
            'eyebrow-hand-built',
            'A hand-built uppercase label. Use <Text variant="eyebrow"> from @ui/typography/text and pick size, color and as.',
          ),
        );
      }
    });
    return findings;
  },
};

export default area;
