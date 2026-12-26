import type {
  McpCardFact,
  McpCardView,
} from '@mcp/shared/interfaces/mcp-app.interface';
import {
  fact,
  formatAmount,
  list,
  metric,
  modelFact,
  record,
  rows,
  single,
  summaryCard,
  text,
  words,
} from '@mcp/ui/card-fields';

/** Cards for coded motion graphics: what can be made, and what a run costs. */

const UNAVAILABLE_REASONS: Readonly<Record<string, string>> = {
  vision_support_unverified: 'Not confirmed to check its own renders.',
  visual_code_renderer_configuration_invalid:
    'The renderer is not set up correctly, so nothing can be rendered right now.',
  visual_code_renderer_unavailable:
    'The renderer is offline, so nothing can be rendered right now.',
  visual_model_unpriced_or_unavailable: 'This model cannot be used right now.',
};

const FORMAT_LABELS: Readonly<Record<string, string>> = {
  jpeg: 'JPEG',
  mp4: 'MP4',
  png: 'PNG',
};

function reasonText(code: string): string {
  return UNAVAILABLE_REASONS[code] ?? (code ? `${words(code)}.` : '');
}

function formatLabel(format: string): string {
  return FORMAT_LABELS[format] ?? format.toUpperCase();
}

function dimensions(width: unknown, height: unknown): string {
  return typeof width === 'number' && typeof height === 'number'
    ? `${width} × ${height}`
    : '';
}

function modelOf(row: Record<string, unknown>): { key: string; label: string } {
  return { key: text(row, 'key'), label: text(row, 'label') };
}

/** The size, length and frame rate of a composition. */
function settingsFacts(settings: Record<string, unknown>): McpCardFact[] {
  const { durationFrames, fps } = settings;
  return [
    ...fact('Size', dimensions(settings.width, settings.height)),
    ...(typeof durationFrames === 'number' && typeof fps === 'number' && fps > 0
      ? fact('Length', `${formatAmount(durationFrames / fps)}s`)
      : []),
    ...(typeof fps === 'number' ? fact('Frame rate', `${fps} fps`) : []),
  ];
}

/** `get_visual_code_catalog`: whether it works now, with which models and limits. */
export function buildVisualCodeCatalogView(
  data: Record<string, unknown>,
): McpCardView {
  const isAvailable = data.isAvailable === true;
  const models = rows(data.models);
  const usable = models.filter((model) => model.isAvailable === true);
  const limits = record(data.limits);
  const defaultModel = models.find(
    (model) => text(model, 'key') === text(data, 'defaultModelKey'),
  );
  const seconds = limits.maxDurationSeconds;
  const frameRates = (
    Array.isArray(limits.allowedFps) ? limits.allowedFps : []
  ).filter((value) => typeof value === 'number');
  const title = 'Motion graphics';
  // Models and limits say nothing while nothing can be rendered.
  if (!isAvailable) {
    return single(
      title,
      summaryCard(
        title,
        [
          {
            label: 'Rendering',
            status: 'needs_attention',
            value: 'Unavailable',
          },
        ],
        {
          description: reasonText(text(data, 'unavailableReason')),
          id: 'visual-code-catalog',
        },
      ),
    );
  }
  return single(
    title,
    summaryCard(
      title,
      [
        {
          label: 'Rendering',
          status: 'active',
          value: 'Available',
        },
        ...(defaultModel
          ? modelFact('Default model', [modelOf(defaultModel)])
          : fact('Default model', 'None set')),
        ...modelFact('Models', [
          ...new Map(
            usable
              .map(modelOf)
              .filter((model) => model.label)
              .map((model) => [model.label, model]),
          ).values(),
        ]),
        ...(models.length > usable.length
          ? fact(
              'Unavailable models',
              `${models.length - usable.length} of ${models.length}`,
            )
          : []),
        ...fact('Largest size', dimensions(limits.maxWidth, limits.maxHeight)),
        ...(typeof limits.maxPixels === 'number'
          ? fact('Most pixels per frame', formatAmount(limits.maxPixels))
          : []),
        ...(typeof seconds === 'number'
          ? fact('Longest video', `${formatAmount(seconds)}s`)
          : []),
        ...(frameRates.length
          ? fact('Frame rates', `${frameRates.join(', ')} fps`)
          : []),
        ...fact(
          'Formats',
          list(data.outputFormats).map(formatLabel).join(', '),
        ),
      ],
      {
        description: usable.length ? '' : 'No model can be used right now.',
        id: 'visual-code-catalog',
        metrics: metric(
          'Credits per second of rendering',
          data.creditsPerSecond,
          {
            isPrimary: true,
          },
        ),
      },
    ),
  );
}

/** `quote_visual_code_generation`: the most a run can cost, and for what. */
export function buildVisualCodeQuoteView(
  data: Record<string, unknown>,
): McpCardView {
  const title = 'Motion graphics quote';
  const formats = rows(data.outputRequests).map((request) =>
    formatLabel(text(request, 'format')),
  );
  return single(
    title,
    summaryCard(
      title,
      [
        ...settingsFacts(record(data.settings)),
        ...fact('Output', [...new Set(formats.filter(Boolean))].join(', ')),
        ...fact('Repairs included', data.maximumRepairs),
        ...fact(
          'Model billing',
          data.isByok === true ? 'Your own API key' : '',
        ),
      ],
      {
        id: 'visual-code-quote',
        metrics: [
          ...metric('Credits at most', data.maximumCredits, {
            isPrimary: true,
          }),
          ...metric('Writing', data.authoringCredits),
          ...metric('Checking', data.inspectionCredits),
          ...metric('Rendering', data.renderCredits),
        ],
      },
    ),
  );
}
