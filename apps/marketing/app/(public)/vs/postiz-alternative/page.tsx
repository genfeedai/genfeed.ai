import { stringifyJsonLd } from '@data/json-ld';
import {
  buildPostizAlternativeJsonLd,
  POSTIZ_ALTERNATIVE_DESCRIPTION,
  POSTIZ_ALTERNATIVE_PATH,
  POSTIZ_ALTERNATIVE_TITLE,
} from '@data/postiz-alternative.data';
import PostizAlternativeContent from '@public/vs/postiz-alternative/postiz-alternative-content';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';

export const generateMetadata = createPageMetadataWithCanonical(
  POSTIZ_ALTERNATIVE_TITLE,
  POSTIZ_ALTERNATIVE_DESCRIPTION,
  POSTIZ_ALTERNATIVE_PATH,
);

export default function PostizAlternativePage(): React.ReactElement {
  return (
    <>
      <script type="application/ld+json">
        {stringifyJsonLd(buildPostizAlternativeJsonLd())}
      </script>
      <PostizAlternativeContent />
    </>
  );
}
