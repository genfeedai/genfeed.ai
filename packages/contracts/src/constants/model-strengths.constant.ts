/**
 * What a visual model is good at, in the vocabulary the router matches a
 * prompt against. A model's strengths live in `recommendedFor`: derived from
 * its provider metadata, or set by an operator, who then owns the list.
 */
export const MODEL_STRENGTHS = [
  'photorealistic',
  'portrait',
  'landscape',
  'cinematic',
  'artistic',
  'product',
  'text-rendering',
] as const;

export type ModelStrength = (typeof MODEL_STRENGTHS)[number];

/** One line per strength: what a prompt has to ask for to call for it. */
export const MODEL_STRENGTH_DESCRIPTIONS: Readonly<
  Record<ModelStrength, string>
> = {
  artistic:
    'Illustration, anime, cartoon, painting, abstract or any stylized, non-photographic look',
  cinematic: 'Film-like scenes: dramatic lighting, camera moves, movie framing',
  landscape: 'Scenery, nature, outdoor environments, wide establishing shots',
  photorealistic: 'Realistic photographs of real-world subjects',
  portrait: 'A person, face, character or avatar as the main subject',
  product: 'Product shots, packaging, e-commerce, ads for a physical item',
  'text-rendering':
    'Legible written text inside the image: posters, logos, titles, signs',
};

export function isModelStrength(value: unknown): value is ModelStrength {
  return (
    typeof value === 'string' &&
    MODEL_STRENGTHS.some((strength) => strength === value)
  );
}
