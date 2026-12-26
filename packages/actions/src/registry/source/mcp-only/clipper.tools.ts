import { CLIPPER_HIGHLIGHT_COUNT_MAXIMUM } from '@genfeedai/contracts/constants/tool-credit.constant';
import type { SourceTool } from '../../../interfaces/source-tool.interface';

/**
 * Clip-projects MCP surface (epic #1234 / issue #1245).
 *
 * Thin passthroughs to the live `clipper-projects` API (no business logic in the
 * MCP layer): analyze a source video for highlights, review them, generate
 * clips, and read project/clip status + results — the same lifecycle the API
 * and frontend expose.
 *
 * `run_clipper` advertises both supported modes (`avatar` | `raw-cut`).
 * Provider-specific avatar inputs are enforced conditionally in the handler
 * rather than as unconditional JSON-schema requirements.
 */
export const MCP_CLIP_TOOLS: SourceTool[] = [
  {
    creditCost: 0,
    description:
      'Start a clip project from a Library video and find its viral highlights: extracts audio, transcribes, and LLM-detects segments. Upload a video to the Library first if it is not there. Analysis does not charge credits. Poll with get_clipper_project or get_clipper_highlights.',
    mcpDescription:
      'Start a clip project from a Library video and find its highlights by transcription and LLM analysis. Upload the video first if needed. Free; poll get_clipper_project or get_clipper_highlights.',
    name: 'analyze_clipper_project',
    parameters: {
      properties: {
        assetId: {
          description: 'Library video to analyze, 15 seconds or longer',
          minLength: 1,
          type: 'string',
        },
        brandId: {
          description:
            'Brand of the project; the video must be in it or shared',
          type: 'string',
        },
        language: {
          default: 'en',
          description: 'Language code for transcription',
          type: 'string',
        },
        maxClips: {
          default: 10,
          description: `Maximum number of highlights to detect (1-${CLIPPER_HIGHLIGHT_COUNT_MAXIMUM})`,
          maximum: CLIPPER_HIGHLIGHT_COUNT_MAXIMUM,
          minimum: 1,
          type: 'number',
        },
        minViralityScore: {
          default: 50,
          description: 'Minimum virality score threshold (0-100)',
          maximum: 100,
          minimum: 0,
          type: 'number',
        },
        name: {
          description: 'Optional project name',
          type: 'string',
        },
      },
      required: ['assetId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      "Get the detected highlights for a clip project after analysis. Returns the highlights array plus the project's current status.",
    mcpDescription:
      'Read detected clipper-project highlights and current status after analysis.',
    name: 'get_clipper_highlights',
    parameters: {
      properties: {
        projectId: {
          description: 'The clip project ID',
          type: 'string',
        },
      },
      required: ['projectId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Read a clip project by ID: status, progress, highlights, and generated clip results (with playable video URLs when ready). Poll this after analyze or generate.',
    name: 'get_clipper_project',
    parameters: {
      properties: {
        projectId: {
          description: 'The clip project ID',
          type: 'string',
        },
      },
      required: ['projectId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Generate clips from selected highlights. HeyGen avatar clips are held per clip at the per-second avatar rate and settle to the rendered length. Avatar: avatarId+voiceId (HeyGen/Argil) or character ref (GenfeedAI); raw-cut: neither.',
    mcpDescription:
      'Generate selected highlights. HeyGen avatar holds use estimated per-clip seconds and settle to rendered length. Avatar requires avatarId+voiceId (HeyGen/Argil) or character reference (GenfeedAI); raw-cut requires neither.',
    name: 'run_clipper',
    parameters: {
      properties: {
        avatarId: {
          description: 'Avatar ID (avatar mode)',
          type: 'string',
        },
        avatarProvider: {
          default: 'heygen',
          description: 'Avatar provider',
          enum: ['heygen', 'argil', 'genfeedai'],
          type: 'string',
        },
        editedHighlights: {
          description: 'Per-highlight id/title/summary.',
          items: {
            properties: {
              id: { type: 'string' },
              summary: {
                description: 'Script for generation',
                type: 'string',
              },
              title: {
                description: 'Generation title',
                type: 'string',
              },
            },
            required: ['id', 'title', 'summary'],
            type: 'object',
          },
          type: 'array',
        },
        mode: {
          default: 'avatar',
          description:
            'avatar uses the provider; raw-cut burns captions, no avatar/voice',
          enum: ['avatar', 'raw-cut'],
          type: 'string',
        },
        projectId: {
          description: 'Analyzed clip project ID',
          type: 'string',
        },
        selectedHighlightIds: {
          description: 'Highlight IDs',
          items: { type: 'string' },
          type: 'array',
        },
        voiceId: {
          description: 'Voice ID (avatar mode)',
          type: 'string',
        },
      },
      required: ['projectId', 'selectedHighlightIds', 'editedHighlights'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'List clip projects in your organization, most recent first. Returns id, name, status, and progress for each.',
    name: 'get_clipper_projects',
    parameters: {
      properties: {
        limit: {
          default: 10,
          description: 'Maximum number of projects to return',
          maximum: 50,
          type: 'number',
        },
        offset: {
          default: 0,
          description: 'Offset for pagination',
          type: 'number',
        },
      },
      type: 'object',
    },
    requiredRole: 'user',
  },
];
