'use client';

import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  ComponentSize,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { CreativeAppAgentContext } from '@genfeedai/contracts/interfaces';
import { useSettingsHref } from '@hooks/navigation/use-settings-href';
import Card from '@ui/card/Card';
import Container from '@ui/layout/container/Container';
import CreativeAppWorkspace from '@ui/layout/creative-app-workspace/CreativeAppWorkspace';
import Loading from '@ui/loading/default/Loading';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import Spinner from '@ui/primitives/spinner';
import { Scissors, Search } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import ConversationOutputPage from '@/components/side-panel/ConversationOutputPage';
import { useCreativeAppAgentContext } from '@/hooks/agent/use-creative-app-agent-context/use-creative-app-agent-context';
import type {
  ClipperAvatarQualityChoice,
  ClipperWorkspaceProps,
  ProviderOption,
} from '@/props/studio/clipper.props';
import ClipperIngredientImport from './ClipperIngredientImport';
import ClipperAvatarQualitySelect from './components/ClipperAvatarQualitySelect';
import ClipperInputForm from './components/ClipperInputForm';
import ClipperModeSelector from './components/ClipperModeSelector';
import ClipperNewPane from './components/ClipperNewPane';
import ClipperProgressView from './components/ClipperProgressView';
import ClipperProjectsPane from './components/ClipperProjectsPane';
import ClipperReferenceFrameSelector from './components/ClipperReferenceFrameSelector';
import ClipperSourceFailureActions from './components/ClipperSourceFailureActions';
import ClipperSourcePreview from './components/ClipperSourcePreview';
import HighlightReviewCard from './components/HighlightReviewCard';
import { useStudioClipperPage } from './useStudioClipperPage';
import { clipperSourceFailureKey } from './utils/clipper-source-failure-key';

const PROVIDER_OPTIONS: Array<
  Omit<ProviderOption, 'description'> & {
    descriptionKey:
      | 'providerBestQuality'
      | 'providerAtomAvatars'
      | 'providerManagedGeneration';
  }
> = [
  {
    descriptionKey: 'providerBestQuality',
    disabled: false,
    label: 'HeyGen',
    value: 'heygen',
  },
  {
    descriptionKey: 'providerAtomAvatars',
    disabled: false,
    label: 'Argil',
    value: 'argil',
  },
  {
    descriptionKey: 'providerManagedGeneration',
    disabled: false,
    label: 'GenfeedAI',
    value: 'genfeedai',
  },
];

/**
 * Clipper with no project open is one workspace: the prompt that imports a
 * source on the left, the brand's projects on the right. An open project is a
 * conversation, with its source, clips and transcript in the side panel.
 * A Library video (`?video=<id>`) becomes a project and opens.
 */
export default function ClipperWorkspace({ projectId }: ClipperWorkspaceProps) {
  const videoId = useSearchParams().get('video');

  if (projectId) return <ClipperProjectWorkspace projectId={projectId} />;
  if (videoId) return <ClipperIngredientImport videoId={videoId} />;
  return <ClipperHome />;
}

function ClipperHome() {
  const t = useTranslations('pages.studioClipper');

  return (
    <CreativeAppWorkspace
      agent={<ClipperNewPane />}
      agentTitle={t('newProject')}
      outputLabel={t('allProjects')}
    >
      <ClipperProjectsPane />
    </CreativeAppWorkspace>
  );
}

function ClipperProjectWorkspace({ projectId }: { projectId: string }) {
  const t = useTranslations('pages.studioClipper');
  const clipperPage = useStudioClipperPage({ projectId });
  const projectName = clipperPage.project?.name;
  useRegisterBreadcrumbLeaf(projectId, projectName);
  // With a project open, change requests belong to it; the agent only needs
  // to know which one that is.
  const creativeApp = useMemo<CreativeAppAgentContext>(
    () => ({
      app: 'clipper',
      openProjectId: projectId,
      projects: [{ id: projectId, title: projectName || t('newProject') }],
    }),
    [projectId, projectName, t],
  );
  useCreativeAppAgentContext(creativeApp);

  return (
    <ConversationOutputPage>
      <Container label={t('clipper')} titleVisibility="sr-only">
        <div className="flex w-full flex-col gap-4">
          <p className="text-sm text-muted-foreground">{t('description')}</p>
          <ClipperProjectDetail {...clipperPage} />
        </div>
      </Container>
    </ConversationOutputPage>
  );
}

function ClipperProjectDetail(props: ReturnType<typeof useStudioClipperPage>) {
  const t = useTranslations('pages.studioClipper');
  const settingsHref = useSettingsHref();
  if (props.isHydrating || !props.project)
    return <ClipperProjectControls {...props} />;
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="min-w-0">
        <ClipperSourcePreview
          name={props.project.name}
          sourceVideoUrl={props.project.sourceVideoUrl || props.youtubeUrl}
          transcriptText={props.project.transcriptText}
          source={props.project.source}
        />
      </div>
      <div className="min-w-0 space-y-4">
        {props.step !== 'input' &&
        props.project.source?.flow !== 'review' &&
        props.generationMode === 'avatar' &&
        !props.identityDefaults.isComplete ? (
          <p className="text-sm text-muted-foreground">
            {t('avatarDefaultsHint')}{' '}
            <Link
              href={settingsHref(APP_ROUTES.SETTINGS.GENERAL)}
              className="underline"
            >
              {t('configureAvatarDefaults')}
            </Link>
          </p>
        ) : null}
        <ClipperProjectControls {...props} />
      </div>
    </div>
  );
}

function ClipperProjectControls({
  avatarId,
  avatarProvider,
  clipsService,
  draftFilename,
  draftSaveState,
  editedHighlights,
  error,
  generationMode,
  handleAnalyze,
  handleGenerate,
  handleRetryFailedClips,
  handleRetrySource,
  handleSelectReferenceFrame,
  handleStartFromYoutube,
  handleUploadInstead,
  identityDefaults,
  isHydrating,
  isSubmitting,
  maxClips,
  minViralityScore,
  pendingReferenceFrameId,
  project,
  referenceFrameError,
  retryReferenceFrameSelection,
  selectedCount,
  selectedIds,
  setAvatarId,
  setAvatarProvider,
  setGenerationMode,
  setMaxClips,
  setMinViralityScore,
  setSourceFile,
  setSourceKind,
  setVoiceId,
  setYoutubeUrl,
  sourceFile,
  sourceKind,
  step,
  toggleHighlight,
  updateHighlightScript,
  updateHighlightTitle,
  uploadProgress,
  voiceId,
  youtubeUrl,
}: ReturnType<typeof useStudioClipperPage>) {
  const selectionLabels = useTranslations('ui.selectionGroups');
  const t = useTranslations('pages.studioClipper');
  const [avatarQuality, setAvatarQuality] =
    useState<ClipperAvatarQualityChoice>('auto');
  if (isHydrating) {
    return (
      <Loading
        className="min-h-64"
        layout="block"
        size={ComponentSize.LG}
        tone="primary"
      />
    );
  }

  if (step === 'input' && project) {
    return (
      <ClipperInputForm
        sourceOnly={project.status === 'draft'}
        draftFilename={draftFilename}
        draftSaveState={draftSaveState}
        generationMode={generationMode}
        youtubeUrl={youtubeUrl}
        onSetYoutubeUrl={setYoutubeUrl}
        maxClips={maxClips}
        onSetMaxClips={setMaxClips}
        minViralityScore={minViralityScore}
        onSetMinViralityScore={setMinViralityScore}
        onSetSourceFile={setSourceFile}
        onSetSourceKind={setSourceKind}
        error={error}
        isSubmitting={isSubmitting}
        onAnalyze={handleAnalyze}
        onModeChange={setGenerationMode}
        onStartQuick={handleStartFromYoutube}
        quickStartHint={
          generationMode === 'raw-cut'
            ? t('quickStartHintRawCut')
            : identityDefaults.isComplete
              ? t('quickStartHintConfigured')
              : t('quickStartHintNoDefaults')
        }
        sourceFile={sourceFile}
        sourceKind={sourceKind}
        uploadProgress={uploadProgress}
      />
    );
  }

  if (step === 'progress' && project) {
    return (
      <ClipperProgressView
        project={project}
        error={error}
        isSubmitting={isSubmitting}
        selectedCount={project.estimatedClips ?? selectedCount}
        clipsService={clipsService}
        onRetryFailedClips={handleRetryFailedClips}
        onRetrySource={handleRetrySource}
        onUploadInstead={handleUploadInstead}
        uploadProgress={uploadProgress}
      />
    );
  }

  if (step === 'review' && project) {
    const isAnalyzing =
      project.status !== 'analyzed' && project.status !== 'failed';
    const isManagedProvider = avatarProvider === 'genfeedai';
    const sourceFailureKey = clipperSourceFailureKey(
      project.source?.failure?.code,
    );
    const hasSelectedReference = Boolean(
      project.referenceFrames?.selectedCandidateId,
    );

    return (
      <div className="w-full">
        <div className="mb-8">
          <div className="flex items-center gap-3">
            <Search className="size-5 text-primary" />
            <h2 className="text-2xl font-semibold text-foreground">
              {t('reviewHighlights')}
            </h2>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            {isAnalyzing
              ? t('processingSource')
              : project.status === 'failed'
                ? t('sourceNotAnalyzed')
                : editedHighlights.length > 0
                  ? `Found ${editedHighlights.length} highlights. Edit scripts, deselect weak clips, then generate.`
                  : null}
          </p>
        </div>

        {isAnalyzing ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-20">
            <Spinner className="mb-4" size={ComponentSize.LG} tone="primary" />
            <InlineMessage tone="muted">
              {project.source?.status === 'downloading'
                ? t('downloadingSource')
                : project.source?.status === 'extracting'
                  ? t('extractingSourceAudio')
                  : t('transcribingAndAnalyzingSource')}
            </InlineMessage>
          </div>
        ) : project.status === 'failed' ? (
          <div className="space-y-3">
            <Alert variant="destructive">
              {sourceFailureKey
                ? t(sourceFailureKey)
                : (project.source?.failure?.message ??
                  project.error ??
                  t('sourceProcessingFailed'))}
            </Alert>
            {project.source?.status === 'failed' ? (
              <ClipperSourceFailureActions
                error={error}
                isSubmitting={isSubmitting}
                mode={project.mode}
                onRetrySource={handleRetrySource}
                onUploadInstead={handleUploadInstead}
                source={project.source}
                uploadProgress={uploadProgress}
              />
            ) : null}
          </div>
        ) : editedHighlights.length === 0 ? (
          <Alert variant="warning">{t('noHighlightsFound')}</Alert>
        ) : (
          <>
            <div className="mb-6">
              <ClipperReferenceFrameSelector
                error={referenceFrameError}
                onRetry={retryReferenceFrameSelection}
                onSelect={(candidateId) =>
                  void handleSelectReferenceFrame(candidateId)
                }
                pendingCandidateId={pendingReferenceFrameId}
                referenceFrames={project.referenceFrames}
              />
            </div>

            <div className="space-y-3">
              {editedHighlights.map((highlight) => (
                <HighlightReviewCard
                  key={highlight.id}
                  highlight={highlight}
                  selected={selectedIds.has(highlight.id)}
                  onToggle={() => toggleHighlight(highlight.id)}
                  onTitleEdit={(text) =>
                    updateHighlightTitle(highlight.id, text)
                  }
                  onScriptEdit={(text) =>
                    updateHighlightScript(highlight.id, text)
                  }
                  projectId={project.projectId}
                  clipsService={clipsService}
                />
              ))}
            </div>

            <Card className="mt-6">
              <ClipperModeSelector
                mode={generationMode}
                onModeChange={setGenerationMode}
              />
            </Card>

            {generationMode === 'avatar' ? (
              <Card gap={CardGap.LG} className="mt-4">
                <h3 className="text-sm font-medium text-foreground">
                  {t('avatarConfiguration')}
                </h3>
                {!isManagedProvider ? (
                  <div className="grid grid-cols-2 gap-4">
                    <div className="flex flex-col gap-1.5">
                      <Label
                        htmlFor="avatar-id-review"
                        className="text-xs text-muted-foreground font-normal"
                      >
                        {t('avatarId')}
                      </Label>
                      <Input
                        id="avatar-id-review"
                        type="text"
                        value={avatarId}
                        onChange={(event) => setAvatarId(event.target.value)}
                        placeholder={`${avatarProvider === 'argil' ? 'Argil' : 'HeyGen'} avatar ID`}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label
                        htmlFor="voice-id-review"
                        className="text-xs text-muted-foreground font-normal"
                      >
                        {t('voiceId')}
                      </Label>
                      <Input
                        id="voice-id-review"
                        type="text"
                        value={voiceId}
                        onChange={(event) => setVoiceId(event.target.value)}
                        placeholder={`${avatarProvider === 'argil' ? 'Argil' : 'HeyGen'} voice ID`}
                      />
                    </div>
                  </div>
                ) : null}

                <p className="text-xs text-muted-foreground">
                  {isManagedProvider
                    ? hasSelectedReference
                      ? 'Uses the selected reference frame through managed GenfeedAI generation.'
                      : 'Select a reference frame above. Managed GenfeedAI access must also be enabled for this deployment.'
                    : avatarProvider === 'argil'
                      ? 'Enter the avatar and voice IDs from your Argil account.'
                      : identityDefaults.isComplete
                        ? 'Using configured HeyGen identity defaults and overrides.'
                        : `Missing ${identityDefaults.missing.join(' and ')} defaults. Enter IDs manually or save them in brand defaults.`}
                </p>

                {avatarProvider === 'heygen' ? (
                  <ClipperAvatarQualitySelect
                    onQualityChange={setAvatarQuality}
                    quality={avatarQuality}
                  />
                ) : null}

                <OptionTileGroup
                  ariaLabel={selectionLabels('avatarProvider')}
                  columns={4}
                  onValueChange={setAvatarProvider}
                  value={avatarProvider}
                >
                  {PROVIDER_OPTIONS.map((opt) => (
                    <OptionTile
                      description={t(opt.descriptionKey)}
                      isDisabled={opt.disabled}
                      key={opt.value}
                      size="sm"
                      title={opt.label}
                      value={opt.value}
                    />
                  ))}
                </OptionTileGroup>
              </Card>
            ) : null}

            {error ? (
              <Alert className="mt-4" variant="destructive">
                {error}
              </Alert>
            ) : null}

            <div className="mt-6 flex items-center justify-end">
              <Button
                variant={ButtonVariant.DEFAULT}
                action="clipper.generate"
                onClick={() => handleGenerate(avatarQuality)}
                isDisabled={
                  isSubmitting ||
                  selectedCount === 0 ||
                  (generationMode === 'avatar' &&
                    (isManagedProvider
                      ? !hasSelectedReference
                      : !avatarId || !voiceId))
                }
                isLoading={isSubmitting}
                size={ButtonSize.LG}
                icon={
                  isSubmitting ? (
                    <Spinner size={ComponentSize.SM} />
                  ) : (
                    <Scissors className="size-4" />
                  )
                }
                label={
                  isSubmitting
                    ? 'Generating…'
                    : t(
                        generationMode === 'raw-cut'
                          ? 'generateRawCuts'
                          : 'generateAvatarClips',
                        { count: selectedCount },
                      )
                }
              />
            </div>
          </>
        )}
      </div>
    );
  }

  if (error) {
    return <Alert variant="destructive">{error}</Alert>;
  }

  return (
    <div className="flex min-h-64 items-center justify-center text-sm text-muted-foreground">
      {t('loadingProject')}
    </div>
  );
}
