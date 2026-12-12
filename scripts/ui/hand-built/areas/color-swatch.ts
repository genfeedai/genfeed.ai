import ts from 'typescript';
import type { HandBuiltArea } from '../core';
import {
  classUtilities,
  finding,
  type JsxTag,
  SHARED_PACKAGE,
  tagNameOf,
  walkJsx,
} from '../jsx';

/**
 * A dot or chip filled with a data colour is `ColorSwatch`
 * (`@ui/primitives/color-swatch`); a selectable row of colours is
 * `SwatchPicker` (`@ui/primitives/swatch-picker`).
 */
const SWATCH_SIZE = /^size-(\d+(\.5)?)$/;
const LARGEST_SWATCH_SIZE = 8;
const ROUNDED = /^rounded(-|$)/;

function setsBackgroundColor(tag: JsxTag): boolean {
  return tag.attributes.properties.some(
    (attribute) =>
      ts.isJsxAttribute(attribute) &&
      attribute.name.getText() === 'style' &&
      attribute.initializer !== undefined &&
      ts.isJsxExpression(attribute.initializer) &&
      attribute.initializer.expression !== undefined &&
      ts.isObjectLiteralExpression(attribute.initializer.expression) &&
      attribute.initializer.expression.properties.some(
        (property) => property.name?.getText() === 'backgroundColor',
      ),
  );
}

const area: HandBuiltArea = {
  id: 'color-swatch',
  scan: (source) => {
    if (SHARED_PACKAGE.test(source.file)) {
      return [];
    }
    const findings: ReturnType<HandBuiltArea['scan']> = [];
    walkJsx(source, (tag, _children, constants) => {
      const utilities = [...classUtilities(source, tag, constants)];
      const isSwatch =
        ['span', 'div'].includes(tagNameOf(source, tag)) &&
        utilities.some((utility) => ROUNDED.test(utility)) &&
        utilities.some((utility) => {
          const size = SWATCH_SIZE.exec(utility)?.[1];
          return size !== undefined && Number(size) <= LARGEST_SWATCH_SIZE;
        }) &&
        setsBackgroundColor(tag);
      if (isSwatch) {
        findings.push(
          ...finding(
            source,
            tag,
            'color-swatch-hand-built',
            'Colour swatch by hand. Use ColorSwatch, or SwatchPicker for a selectable row.',
          ),
        );
      }
    });
    return findings;
  },
};

export default area;
