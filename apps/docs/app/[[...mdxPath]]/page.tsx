import { generateStaticParamsFor, importPage } from 'nextra/pages';
import { useMDXComponents as getMDXComponents } from '../../mdx-components';
import {
  buildDocsArticleJsonLd,
  stringifyJsonLd,
  withPageSeoMetadata,
} from '../seo';

export const generateStaticParams = generateStaticParamsFor('mdxPath');

export async function generateMetadata(props: {
  params: Promise<{ mdxPath?: string[] }>;
}) {
  const params = await props.params;
  const { metadata } = await importPage(params.mdxPath);
  return withPageSeoMetadata(metadata, params.mdxPath);
}

const Wrapper = getMDXComponents().wrapper;

export default async function Page(props: {
  params: Promise<{ mdxPath?: string[] }>;
}) {
  const params = await props.params;
  const result = await importPage(params.mdxPath);
  const { default: MDXContent, ...rest } = result;
  const articleJsonLd = buildDocsArticleJsonLd(
    withPageSeoMetadata(result.metadata, params.mdxPath),
    params.mdxPath,
  );
  return (
    <Wrapper {...rest}>
      {articleJsonLd ? (
        <script
          type="application/ld+json"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: JSON-LD built from the page's own metadata and escaped by stringifyJsonLd
          dangerouslySetInnerHTML={{ __html: stringifyJsonLd(articleJsonLd) }}
        />
      ) : null}
      <MDXContent {...props} params={params} />
    </Wrapper>
  );
}
