'use client';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  ButtonVariant,
  formatEnumLabel,
  TurboProjectItemStatus,
  TurboProjectKind,
  TurboProjectStatus,
  TurboProjectStep,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { IngredientsService } from '@services/content/ingredients.service';
import CollectionGrid from '@ui/collection/CollectionGrid';
import CollectionSection from '@ui/collection/CollectionSection';
import UsageCostNote from '@ui/feedback/usage-cost-note/UsageCostNote';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import Field from '@ui/primitives/field';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { MetaLine } from '@ui/typography/meta-line';
import { RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { useTopbarBalances } from '@/hooks/data/billing/use-topbar-balances/use-topbar-balances';
import { useFeatureFlag } from '@/hooks/feature-flags/use-feature-flag';
import TurboIdeasEditor from './TurboIdeasEditor';
import TurboProjectItemCard from './TurboProjectItemCard';
import TurboSchedule from './TurboSchedule';
import TurboWorkflowInputs from './TurboWorkflowInputs';
import type { TurboProjectPageProps } from './turbo-project.types';
import { createTurboProjectsApi } from './turbo-projects-api';
import { isBrandReadyForTurbo } from './turbo-readiness';
import { useTurboProject } from './useTurboProject';

export default function TurboProjectPage({ projectId }: TurboProjectPageProps) {
  const t = useTranslations('pages.turboProjects');
  const locale = useLocale();
  const { brandId, selectedBrand, credentials } = useBrand();
  const { genfeedBalance } = useTopbarBalances();
  const { href } = useOrgUrl();
  const router = useRouter();
  const isIdeasEnabled = useFeatureFlag('turbo_ideas');
  const {
    project,
    error,
    isSaving,
    write,
    update,
    retrySave,
    hasUnsavedChanges,
  } = useTurboProject(projectId, brandId);
  const getUploads = useAuthedService((token: string) => ({
    images: IngredientsService.getInstance('images', token),
    videos: IngredientsService.getInstance('videos', token),
  }));
  const getService = useAuthedService(createTurboProjectsApi);
  const [notice, setNotice] = useState<string | null>(null);
  const [isRerunning, setIsRerunning] = useState(false);
  if (!project)
    return (
      <Container label={t('title')}>
        {error ? (
          <div role="alert">
            <EmptyState surface="card" title={error} />
          </div>
        ) : (
          <InlineMessage tone="muted">{t('loading')}</InlineMessage>
        )}
      </Container>
    );
  const projectName = project.name;
  const ideas = project.kind === TurboProjectKind.IDEAS;
  const draft = project.status === TurboProjectStatus.DRAFT;
  const settings = project.settings.ideas ?? {
    formats: ['image' as const],
    count: 6,
  };
  const readiness = isBrandReadyForTurbo(selectedBrand, settings.formats);
  const isAvatarReady = isBrandReadyForTurbo(selectedBrand, ['avatar']).ready;
  const blocked = isSaving || hasUnsavedChanges;
  const isFreshIdeasDraft = ideas && draft && !(project.items ?? []).length;
  const items = project.items ?? [];
  const quote = project.quote;
  // A pending quote already has its own accept button.
  const canRequestQuote =
    draft && items.length > 0 && !(ideas && quote && !quote.acceptedAt);
  const canGenerate = !ideas || (isIdeasEnabled && readiness.ready);
  const steps = [
    ideas ? TurboProjectStep.IDEAS : TurboProjectStep.INPUTS,
    TurboProjectStep.REVIEW,
    TurboProjectStep.SCHEDULE,
  ];
  function requestStart(itemId?: string) {
    void write(async (api) => {
      if (ideas) {
        await api.quote(projectId, itemId);
        return api.get(projectId);
      }
      return itemId ? api.retry(projectId, itemId) : api.start(projectId);
    });
  }
  /** Generate ideas and price them in one write so the quote is waiting. */
  function generateAndQuote() {
    if (blocked || !readiness.ready) return;
    void write(async (api) => {
      const written = await api.generateIdeas(projectId, settings);
      // Ideas written without the brand's own rules say so, next to the quote.
      setNotice(written.notice ?? null);
      await api.quote(projectId);
      return api.get(projectId);
    });
  }
  /** Repeat the last run's settings on a fresh project, then open it. */
  async function runAgain() {
    if (!brandId || isRerunning || blocked) return;
    setIsRerunning(true);
    setNotice(null);
    try {
      const service = await getService();
      const next = await service.create({
        brandId,
        kind: TurboProjectKind.IDEAS,
        name: projectName,
      });
      await service.update(next.id, { settings: { ideas: settings } });
      await service.generateIdeas(next.id, settings);
      await service.quote(next.id);
      router.push(href(`${APP_ROUTES.STUDIO.TURBO}/${next.id}`));
    } catch {
      setNotice(t('runAgainFailed'));
      setIsRerunning(false);
    }
  }
  function acceptQuote() {
    if (!quote) return;
    const failed = quote.items.find((line) =>
      items.some(
        (item) =>
          item.id === line.itemId &&
          item.status === TurboProjectItemStatus.FAILED,
      ),
    );
    void write((api) =>
      failed
        ? api.retry(projectId, failed.itemId, quote.id)
        : api.start(projectId, quote.id),
    );
  }
  function upload(files: File[]) {
    for (const file of files) {
      if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) {
        setNotice(t('invalidFile'));
        continue;
      }
      let ingredientId: string | undefined;
      void write(
        async (api) => {
          const category = file.type.startsWith('video/') ? 'videos' : 'images';
          const form = new FormData();
          form.append('file', file);
          form.append(
            'category',
            file.type.startsWith('video/') ? 'VIDEO' : 'IMAGE',
          );
          form.append('brand', brandId);
          if (!ingredientId) {
            const ingredient = await (await getUploads())[category].postUpload(
              form,
              undefined,
              { handledErrorStatuses: [413, 415, 422] },
            );
            ingredientId = ingredient.id;
          }
          return api.addItems(projectId, {
            inputs: [{ ingredientId }],
          });
        },
        undefined,
        true,
      );
    }
  }
  return (
    <Container
      label={t('title')}
      right={
        <SubbarControls
          secondaryActions={
            <Button asChild variant={ButtonVariant.SECONDARY}>
              <Link href={href(APP_ROUTES.STUDIO.TURBO)}>{t('all')}</Link>
            </Button>
          }
        />
      }
    >
      <div className="flex flex-col gap-6">
        {!isFreshIdeasDraft && (
          <Field label={t('name')}>
            <Input
              aria-label={t('name')}
              value={project.name}
              maxLength={120}
              onChange={(event) => {
                if (event.target.value.trim())
                  void update({ name: event.target.value });
              }}
            />
          </Field>
        )}
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {!isFreshIdeasDraft && <span>{formatEnumLabel(project.status)}</span>}
          <InlineMessage as="span" tone="muted">
            {isSaving
              ? t('saving')
              : hasUnsavedChanges
                ? t('unsaved')
                : isFreshIdeasDraft
                  ? null
                  : t('saved')}
          </InlineMessage>
          {ideas && !draft && (
            <Button
              variant={ButtonVariant.SECONDARY}
              icon={<RefreshCw aria-hidden="true" />}
              isDisabled={blocked || !isIdeasEnabled || !readiness.ready}
              isLoading={isRerunning}
              onClick={() => void runAgain()}
            >
              {t('runAgain')}
            </Button>
          )}
          {project.reviewTurboRunId && (
            <Button asChild variant={ButtonVariant.LINK}>
              <Link href={href(APP_ROUTES.PUBLISHING.APPROVALS)}>
                {t('reviewInbox')}
              </Link>
            </Button>
          )}
        </div>
        {error && (
          <div className="flex flex-col items-start gap-2">
            <InlineMessage tone="error">{error}</InlineMessage>
            <Button
              variant={ButtonVariant.SECONDARY}
              onClick={() => void retrySave()}
            >
              {t('retrySave')}
            </Button>
          </div>
        )}
        {notice && <InlineMessage tone="muted">{notice}</InlineMessage>}
        {isFreshIdeasDraft ? null : (
          <OptionTileGroup
            ariaLabel={t('stepsLabel')}
            columns={4}
            onValueChange={(step) => void update({ step })}
            value={project.step}
          >
            {steps.map((step) => (
              <OptionTile
                key={step}
                layout="stack"
                size="sm"
                title={t(step)}
                value={step}
              />
            ))}
          </OptionTileGroup>
        )}
        {ideas && !isIdeasEnabled && (
          <InlineMessage tone="error">{t('ideasDisabled')}</InlineMessage>
        )}
        {ideas && !readiness.ready && (
          <CollectionSection title={t('readiness')}>
            <ul className="space-y-2">
              {readiness.reasons.map((reason) => (
                <li key={reason}>
                  <Button asChild variant={ButtonVariant.LINK}>
                    <Link href={href(APP_ROUTES.SETTINGS.AGENT)}>{reason}</Link>
                  </Button>
                </li>
              ))}
            </ul>
          </CollectionSection>
        )}
        {draft && project.step === TurboProjectStep.IDEAS && (
          <TurboIdeasEditor
            isAvatarReady={isAvatarReady}
            name={project.name}
            settings={settings}
            canGenerate={!blocked && readiness.ready}
            disabled={!isIdeasEnabled}
            onChange={(next) => void update({ settings: { ideas: next } })}
            onGenerate={generateAndQuote}
            onNameChange={(name) => void update({ name })}
          />
        )}
        {draft && project.step === TurboProjectStep.INPUTS && (
          <TurboWorkflowInputs disabled={blocked} onUpload={upload} />
        )}
        {canRequestQuote && (
          <Button
            isDisabled={blocked || !canGenerate}
            onClick={() => requestStart()}
          >
            {ideas ? t('getQuote') : t('startWorkflow')}
          </Button>
        )}
        {quote && !quote.acceptedAt && (
          <CollectionSection title={t('quote')}>
            <p>{t('quoteTotal', { count: quote.items.length })}</p>
            <UsageCostNote credits={quote.total} remaining={genfeedBalance} />
            <ul>
              {quote.items.map((line) => (
                <li key={line.key}>
                  <MetaLine
                    isInline
                    items={[
                      line.format,
                      line.billingMode === 'byok' ? t('byok') : null,
                    ]}
                  />
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              {t('quoteExpiry', {
                date: formatShortDate(quote.expiresAt),
              })}
            </p>
            <Button
              isDisabled={
                blocked ||
                !canGenerate ||
                Date.parse(quote.expiresAt) <= Date.now()
              }
              onClick={acceptQuote}
            >
              {t('acceptQuote')}
            </Button>
          </CollectionSection>
        )}
        <CollectionSection
          title={t('items')}
          itemCount={items.length}
          isCountVisible
        >
          <CollectionGrid maxColumns={3}>
            {items.map((item) => (
              <TurboProjectItemCard
                key={item.id}
                item={item}
                isDraft={draft}
                disabled={blocked}
                onRemove={() =>
                  void write((api) => api.removeItem(projectId, item.id))
                }
                onRetry={() => requestStart(item.id)}
                onCaption={(caption) =>
                  void write(
                    (api) => api.updateCaption(projectId, item.id, caption),
                    (current) => ({
                      ...current,
                      items: current.items?.map((entry) =>
                        entry.id === item.id ? { ...entry, caption } : entry,
                      ),
                    }),
                    true,
                    `caption:${item.id}`,
                  )
                }
                onReview={(decision, reason) =>
                  void write((api) =>
                    api.review(projectId, {
                      itemIds: [item.id],
                      decision,
                      ...(reason ? { reason } : {}),
                    }),
                  )
                }
              />
            ))}
          </CollectionGrid>
        </CollectionSection>
        {project.step === TurboProjectStep.SCHEDULE && (
          <CollectionSection title={t('schedule')}>
            <TurboSchedule
              targets={project.settings.schedule?.targets ?? []}
              credentials={credentials}
              canSchedule={
                !blocked &&
                items.some(
                  (item) => item.status === TurboProjectItemStatus.APPROVED,
                )
              }
              disabled={false}
              onChange={(targets) =>
                void update({
                  settings: {
                    schedule: { ...project.settings.schedule, targets },
                  },
                })
              }
              onSchedule={() => {
                if (
                  blocked ||
                  !items.some(
                    (item) => item.status === TurboProjectItemStatus.APPROVED,
                  )
                )
                  return;
                void write(async (api) => {
                  const targets = (project.settings.schedule?.targets ?? [])
                    .filter(
                      (target) =>
                        target.isSelected &&
                        credentials.some(
                          (credential) => credential.id === target.credentialId,
                        ),
                    )
                    .map(({ credentialId, platform, scheduledDate }) => ({
                      credentialId,
                      platform,
                      ...(scheduledDate ? { scheduledDate } : {}),
                    }));
                  const result = await api.schedule(projectId, {
                    targets,
                    timezone:
                      Intl.DateTimeFormat(locale).resolvedOptions().timeZone,
                  });
                  setNotice(
                    t('scheduleResult', {
                      scheduled: result.scheduledCount,
                      failed: result.failedCount,
                    }),
                  );
                  return api.get(projectId);
                });
              }}
            />
          </CollectionSection>
        )}
      </div>
    </Container>
  );
}
