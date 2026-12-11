import type { PromptAnalysis } from '@api/services/router/interfaces/router.interfaces';

const HIGH_QUALITY_PROMPT_PATTERN =
  /professional|high quality|detailed|intricate|complex|photorealistic|ultra|4k|hd/;
const SPEED_PROMPT_PATTERN = /quick|fast|simple|draft|rapid|immediate/;
const ARTISTIC_STYLE_PROMPT_PATTERN =
  /anime|cartoon|oil painting|watercolor|sketch|artistic|stylized|illustration/;
const CINEMATIC_PROMPT_PATTERN = /cinematic|movie|film/;
const PHOTO_PROMPT_PATTERN = /photo|photograph|realistic/;
const LANDSCAPE_PROMPT_PATTERN = /landscape|nature|outdoor/;
const PORTRAIT_PROMPT_PATTERN = /portrait|person|face/;
const CREATIVE_PROMPT_PATTERN = /artistic|creative|abstract/;
const WHITESPACE_RUN_PATTERN = /\s+/;

/** The keyword read of a prompt: complexity, style and what it asks for. */
export function analyzePrompt(prompt: string): PromptAnalysis {
  const lowerPrompt = prompt.toLowerCase();

  const hasQualityIndicators = HIGH_QUALITY_PROMPT_PATTERN.test(lowerPrompt);

  const hasSpeedIndicators = SPEED_PROMPT_PATTERN.test(lowerPrompt);

  // Style indicators
  const hasSpecificStyle = ARTISTIC_STYLE_PROMPT_PATTERN.test(lowerPrompt);

  const detectedFeatures: string[] = [];
  if (CINEMATIC_PROMPT_PATTERN.test(lowerPrompt)) {
    detectedFeatures.push('cinematic');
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
  if (CREATIVE_PROMPT_PATTERN.test(lowerPrompt)) {
    detectedFeatures.push('artistic');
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
