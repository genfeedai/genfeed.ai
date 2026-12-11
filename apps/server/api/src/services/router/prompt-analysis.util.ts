import type { PromptAnalysis } from '@api/services/router/interfaces/router.interfaces';

const HIGH_QUALITY_PROMPT_PATTERN =
  /professional|high quality|detailed|intricate|complex|photorealistic|ultra|4k|hd/;
const SPEED_PROMPT_PATTERN = /quick|fast|simple|draft|rapid|immediate/;
const ARTISTIC_STYLE_PROMPT_PATTERN =
  /anime|cartoon|oil painting|watercolor|sketch|artistic|stylized|illustration/;
const CINEMATIC_PROMPT_PATTERN =
  /cinematic|movie|\bfilm|anamorphic|dolly|tracking shot|wide shot|opening shot|final scene|slow motion|handheld|noir|thriller|epic|dramatic|explosion|chase/;
const PHOTO_PROMPT_PATTERN =
  /photo|realistic|documentary|candid|macro lens|shot on|\b\d{2}mm\b|depth of field/;
const LANDSCAPE_PROMPT_PATTERN =
  /landscape|nature|outdoor|mountain|valley|forest|lake|river|ocean|\bsea\b|coast|beach|desert|dunes|fjord|glacier|canyon|waterfall|meadow|fields|terraces|aerial|drone|timelapse|skyline|sunrise|sunset|northern lights/;
const PORTRAIT_PROMPT_PATTERN =
  /portrait|person|\bface|headshot|selfie|profile picture|\b(?:man|woman|girl|boy|teenage|elderly|founder|coworkers?|mascot|barista|singer|people)\b|smiling|laughing|grin\b|looking (?:straight )?at the camera|to the camera/;
const CREATIVE_PROMPT_PATTERN =
  /artistic|creative|abstract|surreal|dreamlike|pixel art|vector|isometric|collage|hand-drawn|crosshatch|ink |anime|manga|cartoon|ghibli|painting/;
const PRODUCT_PROMPT_PATTERN =
  /product|packaging|mockup|e-commerce|catalog|flat lay|ad creative|unboxing|turntable|360|white background|bottle|sneaker|\bshoe|\bwatch\b|earbuds|headphones|perfume|candle|serum|skincare/;
const TEXT_PROMPT_PATTERN =
  /\b(?:says|saying|reading|reads|spells|titled|title|headline|text|letters|lettering|typography|wordmark|logo|sign|slogan|quote|thumbnail|menu)\b/;
const QUOTED_TEXT_PATTERN =
  /['"\u2018\u201c][^'"\u2019\u201d]{2,}['"\u2019\u201d]/;
const SHOUTED_TEXT_PATTERN = /\b[A-Z]{3,}\b/;
const WHITESPACE_RUN_PATTERN = /\s+/;

/** The keyword read of a prompt: complexity, style and what it asks for. */
export function analyzePrompt(prompt: string): PromptAnalysis {
  const lowerPrompt = prompt.toLowerCase();

  const hasQualityIndicators = HIGH_QUALITY_PROMPT_PATTERN.test(lowerPrompt);

  const hasSpeedIndicators = SPEED_PROMPT_PATTERN.test(lowerPrompt);

  // Style indicators
  const hasSpecificStyle = ARTISTIC_STYLE_PROMPT_PATTERN.test(lowerPrompt);

  // Most specific first: the first feature is the one the router leans on when
  // the classifier is unavailable.
  const detectedFeatures: string[] = [];
  if (
    TEXT_PROMPT_PATTERN.test(lowerPrompt) ||
    QUOTED_TEXT_PATTERN.test(prompt) ||
    SHOUTED_TEXT_PATTERN.test(prompt)
  ) {
    detectedFeatures.push('text-rendering');
  }
  if (PRODUCT_PROMPT_PATTERN.test(lowerPrompt)) {
    detectedFeatures.push('product');
  }
  if (CINEMATIC_PROMPT_PATTERN.test(lowerPrompt)) {
    detectedFeatures.push('cinematic');
  }
  if (CREATIVE_PROMPT_PATTERN.test(lowerPrompt) || hasSpecificStyle) {
    detectedFeatures.push('artistic');
  }
  if (PHOTO_PROMPT_PATTERN.test(lowerPrompt)) {
    detectedFeatures.push('photorealistic');
  }
  if (LANDSCAPE_PROMPT_PATTERN.test(lowerPrompt)) {
    detectedFeatures.push('landscape');
  }
  if (PORTRAIT_PROMPT_PATTERN.test(lowerPrompt)) {
    detectedFeatures.push('portrait');
  }

  // Complexity assessment
  let complexity: 'simple' | 'medium' | 'complex' = 'medium';
  if (prompt.length < 50 && !hasQualityIndicators) {
    complexity = 'simple';
  } else if (
    prompt.length > 200 ||
    hasQualityIndicators ||
    detectedFeatures.length > 3
  ) {
    complexity = 'complex';
  }

  return {
    complexity,
    detectedFeatures,
    estimatedLength: prompt.length,
    hasQualityIndicators,
    hasSpecificStyle,
    hasSpeedIndicators,
    keywords: lowerPrompt
      .split(WHITESPACE_RUN_PATTERN)
      .filter((w) => w.length > 3),
  };
}
