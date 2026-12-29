'use client';

import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import { ButtonVariant } from '@genfeedai/contracts';
import type { CreativeAppAgentContext } from '@genfeedai/contracts/interfaces';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import AgentOutputShell from '@ui/layout/agent-output-layout/AgentOutputShell';
import Container from '@ui/layout/container/Container';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { type ReactElement, useMemo } from 'react';
import type { StoryboardRunPageProps } from '@/features/studio/props/storyboard.props';
import StoryboardRunPanel from '@/features/studio/storyboard/components/StoryboardRunPanel';
import StoryboardRunRecipe from '@/features/studio/storyboard/components/StoryboardRunRecipe';
import { useDurableStoryboardRun } from '@/features/studio/storyboard/hooks/use-durable-storyboard-run';
import { useStoryboardCapabilities } from '@/features/studio/storyboard/hooks/use-storyboard-capabilities';
import { useStoryboardRun } from '@/features/studio/storyboard/hooks/use-storyboard-run';
import StoryboardDraftPage from '@/features/studio/storyboard/StoryboardDraftPage';
import { getStoryboardEditorSeed } from '@/features/studio/storyboard/utils/storyboard-editor-seed';
import { buildStoryboardRunEdits } from '@/features/studio/storyboard/utils/storyboard-run';
import { useCreativeAppAgentContext } from '@/hooks/agent/use-creative-app-agent-context/use-creative-app-agent-context';

/** One storyboard run, restored from its latest saved server revision. */
export function LegacyStoryboardRunPage({
  runId,
}: StoryboardRunPageProps): ReactElement {
  const translate = useTranslations('pages.studioStoryboard.runPage');
  const translateAction = useTranslations('ui.quickActions');
  const { href } = useOrgUrl();
  const {
    attachSceneSource,
    cancelScenes,
    error,
    executeScenes,
    preparePausedDraft,
    quoteScenes,
    refresh,
    resumeScenes,
    run,
    saveScenes,
    start,
    status,
    submitForReview,
    vary,
  } = useStoryboardRun(runId);
  useRegisterBreadcrumbLeaf(runId, run?.sourceSnapshot.title);
  const pipeline = run?.scenePipeline;
  const editorSeed = getStoryboardEditorSeed({
    isReady: pipeline?.state === 'ready',
    shotIds:
      run?.concept?.storyboard.map(
        (shot) => shot.id ?? `unavailable-shot-${shot.ordinal}`,
      ) ?? [],
    videos: Object.fromEntries(
      Object.entries(pipeline?.scenes ?? {}).map(([id, shot]) => [
        id,
        shot.video,
      ]),
    ),
    assembly: pipeline?.assembly
      ? { state: pipeline.state, assetId: pipeline.assembly.assetId }
      : undefined,
  });
  const editorAction =
    pipeline?.state !== 'ready' ? undefined : editorSeed.href ? (
      <Button asChild variant={ButtonVariant.SECONDARY}>
        <Link href={href(editorSeed.href)}>
          {translateAction('openInEditor')}
        </Link>
      </Button>
    ) : (
      <InlineMessage as="span" className="max-w-sm" size="xs" tone="muted">
        {editorSeed.reason}
      </InlineMessage>
    );

  if (!run) {
    return (
      <Container label={translate('title')}>
        {status === 'error' ? (
          <div role="alert">
            <EmptyState
              surface="card"
              title={error ?? translate('loadFailed')}
              action={{
                label: translate('retry'),
                onClick: () => void refresh(),
              }}
            />
          </div>
        ) : (
          <InlineMessage tone="muted">{translate('loading')}</InlineMessage>
        )}
      </Container>
    );
  }

  const isWorking = status === 'working';

  return (
    <Container label={run.sourceSnapshot.title} right={editorAction}>
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
        <StoryboardRunRecipe
          isWorking={isWorking}
          key={`${run.id}:${run.revision}`}
          onGenerate={(recipe) => {
            void start(buildStoryboardRunEdits(run, recipe));
          }}
          run={run}
        />
        <StoryboardRunPanel
          error={error}
          isWorking={isWorking}
          onPreparePaidDraft={(specialAdCategories) => {
            const { selector } = run.sourceSnapshot;
            if (
              selector.kind !== 'connected_ad' ||
              selector.platform !== 'meta'
            ) {
              return;
            }
            void preparePausedDraft({
              destination: {
                adAccountId: selector.adAccountId,
                credentialId: selector.credentialId,
              },
              specialAdCategories,
            });
          }}
          onReview={(variantIds) => {
            void submitForReview(variantIds);
          }}
          onVary={() => {
            void vary();
          }}
          run={run}
          sceneActions={{
            attachSceneSource,
            cancelScenes,
            executeScenes,
            quoteScenes,
            resumeScenes,
            saveScenes,
          }}
        />
      </div>
    </Container>
  );
}

/** Native drafts use the neutral API; existing Discovery runs remain reachable until migration. */
export default function StoryboardRunPage({
  runId,
}: StoryboardRunPageProps): ReactElement {
  const translate = useTranslations('pages.studioStoryboard');
  const {
    run,
    error,
    notFound,
    refresh,
    savePlan,
    saveSource,
    transport,
    resetPlan,
    reversePlan,
    approvePlan,
    draftPlan,
    quoteStills,
    generateStills,
    longForm,
    slideshow,
    renders,
    assets,
  } = useDurableStoryboardRun(runId);
  const modelCapabilities = useStoryboardCapabilities(
    runId,
    run?.config.revision,
  );
  // With a run open, change requests belong to it; the agent only needs to
  // know which one that is.
  const creativeApp = useMemo<CreativeAppAgentContext | null>(
    () =>
      run
        ? {
            app: 'storyboard',
            openProjectId: runId,
            projects: [{ id: runId, title: translate('runs.title') }],
          }
        : null,
    [run, runId, translate],
  );
  useCreativeAppAgentContext(creativeApp);
  if (notFound)
    return (
      <AgentOutputShell>
        <LegacyStoryboardRunPage runId={runId} />
      </AgentOutputShell>
    );
  if (run)
    return (
      <StoryboardDraftPage
        run={run}
        transport={transport}
        savePlan={savePlan}
        saveSource={saveSource}
        resetPlan={resetPlan}
        reversePlan={reversePlan}
        approvePlan={approvePlan}
        draftPlan={draftPlan}
        quoteStills={quoteStills}
        generateStills={generateStills}
        longForm={longForm}
        slideshow={slideshow}
        renders={renders}
        assets={assets}
        {...modelCapabilities}
      />
    );
  return (
    <AgentOutputShell>
      <Container label={translate('runs.title')} moduleChrome>
        <div className="mx-auto max-w-5xl space-y-3">
          {error ? (
            <div role="alert">
              <EmptyState
                surface="card"
                title={error}
                action={{
                  label: translate('runPage.retryLoad'),
                  onClick: refresh,
                }}
              />
            </div>
          ) : (
            <InlineMessage tone="muted">
              {translate('runPage.loadingDraft')}
            </InlineMessage>
          )}
        </div>
      </Container>
    </AgentOutputShell>
  );
}
