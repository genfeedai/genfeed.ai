import { describe, expect, it } from 'vitest';
import { dropNonBrowserRuntimeEvent } from './drop-non-browser-runtime-event';

function eventWithFrames(filenames: string[]) {
  return {
    exception: {
      values: [
        {
          stacktrace: {
            frames: filenames.map((filename) => ({ filename })),
          },
        },
      ],
    },
  };
}

describe('dropNonBrowserRuntimeEvent', () => {
  it('drops an error raised inside a Deno-core crawler runtime', () => {
    const event = eventWithFrames([
      'ext:core/01_core.js',
      '<obscura:bootstrap>',
      '<script>',
    ]);

    expect(dropNonBrowserRuntimeEvent(event)).toBeNull();
  });

  it('drops an error raised inside Facebook in-app browser declutter script', () => {
    const event = eventWithFrames(['app://browser_declutter']);

    expect(dropNonBrowserRuntimeEvent(event)).toBeNull();
  });

  it('drops a failed connection raised inside a wallet extension script', () => {
    // Sentry rewrites the extension origin to `app://`; early errors keep it.
    for (const filename of [
      'app:///scripts/inpage.js',
      'chrome-extension://nkbihfbeogaeaoehlefnkodbefgpgknn/scripts/inpage.js',
    ]) {
      expect(
        dropNonBrowserRuntimeEvent(eventWithFrames([filename])),
      ).toBeNull();
    }
  });

  it('keeps an error from a site file that only resembles the wallet script', () => {
    const event = eventWithFrames([
      'app:///_next/static/chunks/scripts/inpage.js',
    ]);

    expect(dropNonBrowserRuntimeEvent(event)).toBe(event);
  });

  it('drops third-party doubleclick fetch noise and ad-wrapper frames', () => {
    const doubleclickEvent = {
      exception: {
        values: [
          {
            type: 'TypeError',
            value: 'Failed to fetch (ad.doubleclick.net)',
          },
        ],
      },
    };
    expect(dropNonBrowserRuntimeEvent(doubleclickEvent)).toBeNull();

    const frameAntEvent = eventWithFrames([
      'app:///gtm.js?id=GTM-NZDVP7H8',
      'app:///frame_ant/frame_ant.js',
    ]);
    expect(dropNonBrowserRuntimeEvent(frameAntEvent)).toBeNull();
  });

  it('keeps an error from the site bundle', () => {
    const event = eventWithFrames([
      'app:///_next/static/chunks/main.js',
      'app:///_next/static/chunks/page.js',
    ]);

    expect(dropNonBrowserRuntimeEvent(event)).toBe(event);
  });

  it('keeps first-party fetch errors', () => {
    const event = {
      exception: {
        values: [
          {
            stacktrace: {
              frames: [{ filename: 'app:///_next/static/chunks/page.js' }],
            },
            type: 'TypeError',
            value: 'Failed to fetch',
          },
        ],
      },
    };

    expect(dropNonBrowserRuntimeEvent(event)).toBe(event);
  });

  describe('the metrics script the Facebook iOS browser injects', () => {
    const missingBridge =
      "undefined is not an object (evaluating 'window.webkit.messageHandlers')";
    const injectedFrames = [
      { filename: 'app:///pricing' },
      {
        filename: 'app:///pricing',
        function: 'processLargestContentfulPaintEvent',
      },
      { filename: 'app:///pricing', function: 'sendDataToNative' },
    ];
    const bridgeEvent = (
      frames: { filename: string; function?: string }[] | undefined,
      value = missingBridge,
    ) => ({
      exception: {
        values: [
          { stacktrace: frames && { frames }, type: 'TypeError', value },
        ],
      },
    });

    it('is dropped when its native bridge is missing', () => {
      expect(
        dropNonBrowserRuntimeEvent(bridgeEvent(injectedFrames)),
      ).toBeNull();
    });

    it.each([
      [
        'the same message from the site bundle',
        bridgeEvent([
          { filename: 'app:///_next/static/chunks/page.js', function: 'share' },
        ]),
      ],
      [
        'the same script called from the site bundle',
        bridgeEvent([
          { filename: 'app:///_next/static/chunks/page.js', function: 'share' },
          ...injectedFrames,
        ]),
      ],
      [
        'the same message from an unknown inline script',
        bridgeEvent([{ filename: 'app:///pricing', function: 'share' }]),
      ],
      ['the same message without a stack', bridgeEvent(undefined)],
      [
        'another failure in the same script, with the bridge present',
        bridgeEvent(injectedFrames, 'Load failed'),
      ],
    ])('keeps %s', (_name, event) => {
      expect(dropNonBrowserRuntimeEvent(event)).toBe(event);
    });
  });

  it('keeps events without a stack trace', () => {
    const event = { message: 'Hydration Error' };

    expect(dropNonBrowserRuntimeEvent(event)).toBe(event);
  });
});
