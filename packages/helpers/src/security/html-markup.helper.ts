/**
 * Every element name that counts as markup. Copy holds placeholders such as
 * `<shot_id>` or `<your-name>` that only look like tags; reading those as HTML
 * drops them from the text and collapses the line breaks around them.
 */
const HTML_TAG_NAMES = new Set(
  (
    'a abbr acronym address applet area article aside audio b base bdi bdo ' +
    'big blockquote body br button canvas caption center cite code col ' +
    'colgroup data datalist dd del details dfn dialog dir div dl dt em embed ' +
    'fieldset figcaption figure font footer form frame frameset h1 h2 h3 h4 ' +
    'h5 h6 head header hgroup hr html i iframe img input ins kbd label legend ' +
    'li link main map mark marquee math menu meta meter nav nobr noframes ' +
    'noscript object ol optgroup option output p param picture pre progress q ' +
    'rp rt ruby s samp script search section select slot small source span ' +
    'strike strong style sub summary sup svg table tbody td template textarea ' +
    'tfoot th thead time title tr track tt u ul var video wbr'
  ).split(' '),
);

const TAG_OPENING_PATTERN = /<\/?([a-z][^\s/<>]*)/gi;
/** Office and feed markup, such as `<o:p>` or `<media:content>`. */
const NAMESPACED_TAG_PATTERN = /^[a-z]+:[a-z]+$/;

function isHtmlTagName(name: string): boolean {
  const lowerCaseName = name.toLowerCase();
  return (
    HTML_TAG_NAMES.has(lowerCaseName) ||
    NAMESPACED_TAG_PATTERN.test(lowerCaseName)
  );
}

/** Whether the text holds a real HTML tag, with a `>` somewhere after it. */
export function containsHtmlTag(text: string): boolean {
  const lastClosing = text.lastIndexOf('>');
  for (const match of text.matchAll(TAG_OPENING_PATTERN)) {
    if (match.index + match[0].length > lastClosing) {
      return false;
    }
    if (isHtmlTagName(match[1] ?? '')) {
      return true;
    }
  }
  return false;
}

/**
 * Escape the `<` of anything that only looks like a tag, so an HTML parser
 * keeps `<shot_id>` as text instead of dropping it as an unknown element.
 */
export function escapeNonHtmlTags(text: string): string {
  return text.replace(TAG_OPENING_PATTERN, (opening, name: string) =>
    isHtmlTagName(name) ? opening : `&lt;${opening.slice(1)}`,
  );
}
