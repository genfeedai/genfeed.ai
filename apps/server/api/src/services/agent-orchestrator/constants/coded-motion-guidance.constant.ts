import type { CuratedActionName } from '@genfeedai/actions';

/** The system prompt line about coded motion, by whether it can be rendered. */
export const CODED_MOTION_PROMPT_LINE = {
  available:
    '- Motion graphics, animated logos or titles, kinetic typography, and requests that name the motion, visual-code or Remotion renderer are coded visual projects, not provider video. Use `quote_visual_code_generation` and then `generate_visual_code`; never send them to a provider video model, and never substitute a different duration than the one asked for.',
  unavailable:
    '- Coded motion is not available here right now: the renderer is offline, so nothing can be rendered. That covers motion graphics, animated logos or titles, kinetic typography, and requests that name the motion, visual-code or Remotion renderer. Do not offer, quote or promise it. When the user asks for it, say so plainly and offer what does work, such as an image or an ordinary video clip. Never start a provider video in its place, even though other requested videos are generated directly: the user chooses that by picking Video in the composer.',
} as const;

/** The same guidance for the planner, which calls no tools. */
export const CODED_MOTION_PLAN_INSTRUCTION = {
  available:
    'Plan motion graphics, animated logos or titles, kinetic typography and visual-code or Remotion requests as a coded visual project (quote_visual_code_generation, then generate_visual_code after approval), never as a provider video model.',
  unavailable:
    'Coded motion (motion graphics, animated logos or titles, kinetic typography and visual-code or Remotion requests) is not available here right now: the renderer is offline, so nothing can be rendered. Never plan it, and never plan a provider video model in its place. Say so plainly and let the person choose what does work, such as an image or an ordinary video clip.',
} as const;

/**
 * Visual-code tools that lead to a render. Reading or cancelling an existing
 * project needs no renderer, so those stay available while it is offline.
 */
export const CODED_MOTION_RENDER_TOOLS: CuratedActionName[] = [
  'get_visual_code_catalog',
  'quote_visual_code_generation',
  'generate_visual_code',
  'revise_visual_code_project',
  'export_visual_code_project',
  'retry_visual_code_project',
];
