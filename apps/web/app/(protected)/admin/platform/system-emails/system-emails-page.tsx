'use client';
import SystemEmailPerformance from '@app/(protected)/admin/platform/system-emails/system-email-performance';
import SystemEmailRangeFilter from '@app/(protected)/admin/platform/system-emails/system-email-range-filter';
import { useSystemEmailRange } from '@app/(protected)/admin/platform/system-emails/use-system-email-range';
import {
  buildLifecycleSystemEmailAction,
  type LifecycleSystemEmailDefinition,
  renderLifecycleSystemEmailParagraphs,
} from '@genfeedai/contracts/constants';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useFilteredData } from '@hooks/utils/use-filtered-data/use-filtered-data';
import { AdminSystemEmailsService } from '@services/admin/system-emails.service';
import { EnvironmentService } from '@services/core/environment.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import Card from '@ui/card/Card';
import SearchField from '@ui/content/search-field/SearchField';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import AdminPageShell from '@ui/layout/admin-page-shell/AdminPageShell';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@ui/primitives/accordion';
import { Badge } from '@ui/primitives/badge';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionRow,
  DefinitionTerm,
} from '@ui/primitives/definition-list';
import { EmptyState } from '@ui/primitives/empty-state';
import { Mail } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { useAdminSearchParam } from '@/components/content/admin-filters/useAdminSearchParam';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import { useNotifyOnLoadError } from '@/hooks/utils/use-notify-on-load-error/use-notify-on-load-error';

const SYSTEM_EMAIL_SKELETON_KEYS = [
  'system-email-skeleton-1',
  'system-email-skeleton-2',
  'system-email-skeleton-3',
] as const;

function resolvePreviewAction(email: LifecycleSystemEmailDefinition): string {
  if (email.action.type === 'checkout-or-app-root') {
    const fallback = buildLifecycleSystemEmailAction(
      email,
      EnvironmentService.apps.app,
    );

    return `${email.action.label} -> checkout session URL, fallback ${fallback.label} -> ${fallback.url}`;
  }

  const action = buildLifecycleSystemEmailAction(
    email,
    EnvironmentService.apps.app,
  );

  return `${action.label} -> ${action.url}`;
}

const EMPTY_EMAILS: LifecycleSystemEmailDefinition[] = [];

export default function SystemEmailsPage() {
  const searchT = useTranslations('common.adminSearch');
  const translate = useTranslations('pages.adminPlatform.systemEmails');
  const { search, setSearch } = useAdminSearchParam();
  const range = useSystemEmailRange();

  const notificationsService = NotificationsService.getInstance();
  // Cached: coming back to System emails paints the list it already has while
  // it refreshes.
  const emailsQuery = useAuthedQuery({
    queryFn: async (service, signal) => {
      try {
        const data = await service.getSystemEmails(signal);
        logger.info('System emails loaded', { count: data.length });
        return data;
      } catch (error) {
        if (!signal.aborted) {
          logger.error('Failed to load system emails', error);
        }
        throw error;
      }
    },
    queryKey: ['admin', 'system-emails'],
    service: (token: string) => AdminSystemEmailsService.getInstance(token),
  });
  const emails = emailsQuery.data ?? EMPTY_EMAILS;
  const visibleEmails = useFilteredData({
    data: emails,
    filter: search,
    filterFields: (email) => [
      email.name,
      email.subject,
      email.sequence,
      email.audience,
      email.trigger,
    ],
  });
  const { errorUpdatedAt, isError, isLoading, refetch } = emailsQuery;
  const isRefreshing = emailsQuery.isFetching && !isLoading;
  const handleRefresh = useCallback(async () => {
    await refetch();
  }, [refetch]);

  useNotifyOnLoadError({
    errorUpdatedAt,
    hasError: isError,
    notify: () => notificationsService.error(translate('loadFailed')),
  });

  return (
    <AdminPageShell
      title={translate('title')}
      icon={Mail}
      search={
        <SearchField
          ariaLabel={searchT('systemEmails')}
          onSearch={setSearch}
          placeholder={searchT('systemEmails')}
          value={search}
        />
      }
      onRefresh={handleRefresh}
      isRefreshing={isRefreshing}
      dateRange={<SystemEmailRangeFilter range={range} />}
    >
      <SystemEmailPerformance query={range.query} />
      {isLoading ? (
        <div className="grid gap-4">
          {SYSTEM_EMAIL_SKELETON_KEYS.map((key) => (
            <SkeletonCard key={key} showImage={false} />
          ))}
        </div>
      ) : (
        <WorkspaceSurface
          framed={false}
          tone="muted"
          data-testid="system-emails-surface"
        >
          {visibleEmails.length === 0 ? (
            <EmptyState
              title={search ? translate('emptySearch') : translate('empty')}
            />
          ) : (
            <Card>
              <Accordion type="multiple" className="px-6">
                {visibleEmails.map((email) => (
                  <AccordionItem
                    key={email.id}
                    value={email.id}
                    className="last:border-b-0"
                  >
                    <AccordionTrigger className="gap-4 text-left hover:no-underline">
                      <span className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-foreground">
                            {email.name}
                          </span>
                          <Badge variant="outline">{email.sequence}</Badge>
                          <Badge variant="secondary">{email.visibility}</Badge>
                        </span>
                        <span className="text-xs font-normal text-foreground/60">
                          {email.schedule}
                        </span>
                      </span>
                    </AccordionTrigger>
                    <AccordionContent className="space-y-5">
                      <p className="text-xs text-foreground/50">
                        {email.systemWorkflowId}
                      </p>

                      <DefinitionList columns={3} variant="metrics">
                        <DefinitionRow>
                          <DefinitionTerm variant="label">
                            {translate('labels.trigger')}
                          </DefinitionTerm>
                          <DefinitionDetail className="mt-1">
                            {email.trigger}
                          </DefinitionDetail>
                        </DefinitionRow>
                        <DefinitionRow>
                          <DefinitionTerm variant="label">
                            {translate('labels.schedule')}
                          </DefinitionTerm>
                          <DefinitionDetail className="mt-1">
                            {email.schedule}
                          </DefinitionDetail>
                        </DefinitionRow>
                        <DefinitionRow>
                          <DefinitionTerm variant="label">
                            {translate('labels.audience')}
                          </DefinitionTerm>
                          <DefinitionDetail className="mt-1">
                            {email.audience}
                          </DefinitionDetail>
                        </DefinitionRow>
                      </DefinitionList>

                      <section className="border-t border-border pt-4">
                        <DefinitionList variant="properties">
                          <DefinitionRow>
                            <DefinitionTerm variant="label">
                              {translate('labels.subject')}
                            </DefinitionTerm>
                            <DefinitionDetail className="font-medium text-foreground">
                              {email.subject}
                            </DefinitionDetail>
                          </DefinitionRow>
                          <DefinitionRow>
                            <DefinitionTerm variant="label">
                              {translate('labels.preheader')}
                            </DefinitionTerm>
                            <DefinitionDetail>
                              {email.preheader}
                            </DefinitionDetail>
                          </DefinitionRow>
                          <DefinitionRow>
                            <DefinitionTerm variant="label">
                              {translate('labels.title')}
                            </DefinitionTerm>
                            <DefinitionDetail>{email.title}</DefinitionDetail>
                          </DefinitionRow>
                          <DefinitionRow>
                            <DefinitionTerm variant="label">
                              {translate('labels.cta')}
                            </DefinitionTerm>
                            <DefinitionDetail>
                              {resolvePreviewAction(email)}
                            </DefinitionDetail>
                          </DefinitionRow>
                        </DefinitionList>
                      </section>

                      <section className="space-y-2">
                        <h4 className="text-sm font-semibold text-foreground">
                          {translate('labels.bodyCopy')}
                        </h4>
                        <div className="space-y-2">
                          {renderLifecycleSystemEmailParagraphs(
                            email,
                            'Hi {first name}',
                          ).map((paragraph) => (
                            <p
                              key={paragraph}
                              className="border-l border-border pl-3 text-sm text-foreground/80"
                            >
                              {paragraph}
                            </p>
                          ))}
                        </div>
                      </section>

                      <section className="space-y-2">
                        <h4 className="text-sm font-semibold text-foreground">
                          {translate('labels.skipRules')}
                        </h4>
                        <ul className="grid gap-2 md:grid-cols-2">
                          {email.skipRules.map((rule) => (
                            <li
                              key={rule}
                              className="border-l border-border pl-3 text-sm text-foreground/70"
                            >
                              {rule}
                            </li>
                          ))}
                        </ul>
                      </section>
                    </AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>
            </Card>
          )}
        </WorkspaceSurface>
      )}
    </AdminPageShell>
  );
}
