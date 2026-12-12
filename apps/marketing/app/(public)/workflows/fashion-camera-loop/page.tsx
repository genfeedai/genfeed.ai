import { getAppUrl } from '@data/app-links';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  type CameraWorkflow,
  cameraWorkflowQuery,
} from '@genfeedai/contracts/constants/camera-workflow.constant';
import ButtonTracked from '@web-components/buttons/tracked/ButtonTracked';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';
import PageLayout from '@web-components/PageLayout';

export const generateMetadata = createPageMetadataWithCanonical(
  'Fashion Camera Loop from One Photo',
  'Turn a fashion photo into nine camera angles. Check the stills, preview two moves and join the shots into a silent loop in Genfeed.',
  '/workflows/fashion-camera-loop',
);

const views = [
  ['Full figure', '0 0 160 110'],
  ['Low angle', '26 47 108 74'],
  ['Portrait', '54 -3 52 36'],
  ['High angle', '8 -10 144 99'],
  ['Seam', '66 38 25 17'],
  ['Profile', '61 0 45 31'],
  ['Overhead', '20 -18 120 83'],
  ['Cuff', '91 44 31 21'],
  ['Side view', '48 15 83 57'],
] as const;

function ShotMap() {
  return (
    <figure className="mx-auto max-w-2xl">
      <ol className="grid grid-cols-3 gap-1">
        {views.map(([label, viewBox], index) => (
          <li
            key={label}
            className="overflow-hidden rounded-md border border-border"
          >
            <svg
              className="w-full bg-muted text-foreground"
              aria-hidden="true"
              viewBox={viewBox}
            >
              <g
                transform={
                  index === 5 || index === 8
                    ? 'translate(33 0) scale(.58 1)'
                    : undefined
                }
                stroke="currentColor"
                strokeWidth="0.8"
                strokeLinejoin="round"
                fill="none"
              >
                <path d="M75 26v-6q-8-12 3-16 13-2 10 12l-4 5v5M72 10q5 3 14-1M78 20l5 2" />
                <path
                  d="M73 23l-16 8-8 29 9 2 6-17-4 29h39l-3-29 6 17 9-2-9-29-16-8-6 7z"
                  fill="currentColor"
                  fillOpacity=".15"
                />
                <path d="M72 24l-4 10 6 1-3 3 12 13v23M87 24l4 10-6 1 3 3-7 9M73 23l10 28M87 23l-7 19M64 54l11 1v6l-12-1M96 54l-10 1v6l11-1M51 55l9 2M100 57l9-2M65 74l3 25h8l4-25 4 25h8l3-25M68 99l-5 5h14l-1-5M92 99l5 5H83l1-5" />
                <path
                  d="M64 71h33M52 57l7 2M101 59l7-2M81 51v20"
                  strokeDasharray="1 1"
                />
                <circle cx="85" cy="52" r="1" />
                <circle cx="85" cy="63" r="1" />
              </g>
            </svg>
            <div className="flex items-center gap-1.5 px-2 py-2 text-xs sm:text-sm">
              <span className="font-mono text-muted-foreground">
                0{index + 1}
              </span>
              {label}
            </div>
          </li>
        ))}
      </ol>
      <figcaption className="mt-4 text-sm text-muted-foreground">
        Shot plan &nbsp; 3 → 1 → 2 → 7 → 8 → 9 → 4 → 5 → 6 → 3
      </figcaption>
    </figure>
  );
}

export default async function FashionCameraLoop({
  searchParams,
}: {
  searchParams: Promise<{ utm_source?: string | string[] }>;
}) {
  const source =
    (await searchParams).utm_source === 'vincentshipsit'
      ? 'vincentshipsit'
      : 'genfeed';
  const href = (template: CameraWorkflow) =>
    getAppUrl(
      APP_ROUTES.ONBOARDING.POST_SIGNUP,
      '?' + cameraWorkflowQuery(template, source),
    );
  return (
    <PageLayout
      variant="proof"
      title="Fashion Camera Loop"
      description="Hold one pose and move the camera. Start with a portrait, pull back to reveal the outfit, glide over the stitching and return to the same portrait."
      heroVisual={<ShotMap />}
      heroActions={
        <>
          <ButtonTracked
            asChild
            size={ButtonSize.PUBLIC}
            trackingName="camera_workflow_click"
            trackingData={{
              action: 'use_workflow',
              template: 'fashion-camera-loop',
              source,
            }}
          >
            <a href={href('fashion-camera-loop')}>Use in Genfeed</a>
          </ButtonTracked>
          <ButtonTracked
            asChild
            size={ButtonSize.PUBLIC}
            variant={ButtonVariant.SECONDARY}
            trackingName="camera_workflow_click"
            trackingData={{
              action: 'use_workflow',
              template: 'camera-motion-test',
              source,
            }}
          >
            <a href={href('camera-motion-test')}>Test two moves</a>
          </ButtonTracked>
        </>
      }
      heroProof={
        <p className="max-w-md text-sm leading-6 text-muted-foreground">
          Opening a workflow costs nothing. A full run reserves credits for the
          sheet and all nine moves. For a smaller test, bring three saved stills
          and generate just two clips.
        </p>
      }
    >
      <div className="container mx-auto px-6 pb-20">
        <div className="grid gap-8 md:grid-cols-3">
          {[
            [
              'Review the sheet',
              'Choose one photo you have permission to use. Check all nine views for the same pose, lighting and fit before separating them.',
            ],
            [
              'Check the first join',
              'Inspect the saved stills at full size. Approve two three-second moves and watch the shared frame for any jump in the face or fabric.',
            ],
            [
              'Close the loop',
              'Continue the full run to reuse those clips and make the other seven. Each move slows into a brief hold. Play the last cut back to the first before sharing.',
            ],
          ].map(([title, copy]) => (
            <section key={title}>
              <h2 className="text-xl font-semibold">{title}</h2>
              <p className="mt-3 leading-7 text-muted-foreground">{copy}</p>
            </section>
          ))}
        </div>
        <p className="mt-12 text-sm text-muted-foreground">
          Camera sequence inspired by{' '}
          <a
            className="underline underline-offset-4"
            href="https://github.com/shrimbly/node-banana/blob/9b4718e279d631b47c6b30e5f67e46bd87e84ed4/examples/Fashion-image-to-video.json"
          >
            Node Banana’s fashion workflow
          </a>
          .
        </p>
      </div>
    </PageLayout>
  );
}
