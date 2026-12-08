import { getPublicModelDetail } from '@public/models/[slug]/model-detail-loader';
import { renderModelOg } from '@web-components/og/model-og';

export const revalidate = 300;

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const model = await getPublicModelDetail(slug);

  if (!model) {
    return new Response('Not Found', { status: 404 });
  }

  return await renderModelOg(model);
}
