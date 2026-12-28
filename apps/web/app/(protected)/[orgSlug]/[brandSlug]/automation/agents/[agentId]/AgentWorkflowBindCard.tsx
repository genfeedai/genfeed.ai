import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useDraft } from '@hooks/utils/use-draft/use-draft';
import type { AgentStrategy } from '@services/automation/agent-strategies.service';
import { AgentStrategiesService } from '@services/automation/agent-strategies.service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import PaginationStepper from '@ui/navigation/pagination/PaginationStepper';
import { Button } from '@ui/primitives/button';
import { Input } from '@ui/primitives/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import { toast } from 'sonner';
import type {
  OverrideRow,
  Props,
} from '@/features/automation/props/agent-workflow-bind-card.props';
import { useWorkflowPicker } from '@/features/workflows/workspace/useWorkflowPicker';

const CLEAR_BINDING = '__clear__';

function newOverrideRow(key = '', value = ''): OverrideRow {
  return {
    id:
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `ovr-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    key,
    value,
  };
}

function overridesFromStrategy(strategy: AgentStrategy): OverrideRow[] {
  const rows = strategy.workflowInputOverrides;
  if (!Array.isArray(rows) || rows.length === 0) {
    return [newOverrideRow()];
  }
  return rows.map((row) =>
    newOverrideRow(String(row.key ?? ''), String(row.value ?? '')),
  );
}

export default function AgentWorkflowBindCard({
  agentId,
  onBound,
  strategy,
}: Props) {
  const translate = useTranslations('pages.automation.workflowBinding');
  const getAgentService = useAuthedService((token: string) =>
    AgentStrategiesService.getInstance(token),
  );

  // The brand's workflows read through React Query, so coming back to the
  // agent paints the cached choices at once.
  const brandId = strategy.brandId ?? strategy.brand?.id ?? null;
  const {
    visibleWorkflows,
    hasNextPage,
    page,
    pages,
    setPage,
    isLoading,
    error,
    retry,
  } = useWorkflowPicker({
    activeBrandId: brandId,
    organizationWide: !brandId,
  });
  const options = visibleWorkflows.map((workflow, index) => ({
    id: workflow.id,
    label:
      workflow.label?.trim() || translate('untitled', { number: index + 1 }),
  }));
  const pager = useTranslations('pages.automation.workflows');
  // The form loads the saved binding once per agent; a later read of the same
  // agent never rewrites what is being typed.
  const [selectedId, setSelectedId] = useDraft(
    strategy.preferredWorkflowId ?? '',
    strategy.id,
  );
  const [overrides, setOverrides] = useDraft<OverrideRow[]>(
    overridesFromStrategy(strategy),
    strategy.id,
  );
  const [isSaving, setIsSaving] = useState(false);

  const [picked, setPicked] = useDraft({ id: '', label: '' }, strategy.id);
  const current = options.find((option) => option.id === selectedId);
  const selectedLabel =
    current?.label ||
    (picked.id === selectedId ? picked.label : translate('current'));
  function changePage(next: number) {
    if (current) setPicked(current);
    setPage(next);
  }

  const handleSave = useCallback(async () => {
    setIsSaving(true);
    try {
      const service = await getAgentService();
      const nextId =
        !selectedId || selectedId === CLEAR_BINDING ? '' : selectedId;
      const workflowInputOverrides = overrides
        .map((row) => ({
          key: row.key.trim(),
          value: row.value.trim(),
        }))
        .filter((row) => row.key.length > 0 && row.value.length > 0)
        .map((row) => ({
          key: row.key,
          value: row.value as string | number | boolean,
        }));

      // Empty preferredWorkflowId is treated as unbound by readConfigString.
      await service.update(agentId, {
        preferredWorkflowId: nextId,
        workflowInputOverrides,
      });
      toast.success(
        nextId
          ? translate('notifications.saved')
          : translate('notifications.cleared'),
      );
      await onBound();
    } catch (error) {
      logger.error('Failed to bind workflow to agent', error);
      toast.error(getJsonApiErrorMessage(error, translate('errors.save')));
    } finally {
      setIsSaving(false);
    }
  }, [agentId, getAgentService, onBound, overrides, selectedId, translate]);

  const currentTemplate = strategy.preferredWorkflowTemplateId;

  return (
    <SettingsSection title={translate('title')}>
      <SettingsRow
        description={
          <>
            {translate('description')}
            {currentTemplate && !strategy.preferredWorkflowId
              ? ` ${translate('templateDefault')} ${currentTemplate}`
              : null}
          </>
        }
        htmlFor="agent-bound-workflow"
        label={translate('workflow')}
      >
        <Select
          value={selectedId || CLEAR_BINDING}
          onValueChange={(id) => {
            setSelectedId(id);
            const choice = options.find((option) => option.id === id);
            if (choice) setPicked(choice);
          }}
          disabled={isLoading || isSaving}
        >
          <SelectTrigger className="w-full" id="agent-bound-workflow">
            <SelectValue
              placeholder={
                isLoading ? 'Loading workflows…' : 'Select a workflow'
              }
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={CLEAR_BINDING}>
              {translate('unbound')}
            </SelectItem>
            {selectedId && selectedId !== CLEAR_BINDING && !current && (
              <SelectItem value={selectedId}>{selectedLabel}</SelectItem>
            )}
            {options.map((option) => (
              <SelectItem key={option.id} value={option.id}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {error && (
          <Button
            variant={ButtonVariant.GHOST}
            onClick={retry}
            label={translate('retry')}
          />
        )}
        {(page > 1 || hasNextPage) && (
          <PaginationStepper
            hasNext={hasNextPage}
            hasPrevious={page > 1}
            isDisabled={isLoading || isSaving}
            onNext={() => changePage(page + 1)}
            onPrevious={() => changePage(page - 1)}
            previousLabel={translate('previous')}
            nextLabel={translate('next')}
            status={pager('library.pageStatus', { page, pages })}
          />
        )}
      </SettingsRow>
      <SettingsRow
        description={translate('overrides.description')}
        isStacked
        label={translate('overrides.title')}
      >
        <div className="space-y-2">
          {overrides.map((row, index) => (
            <div
              key={row.id}
              className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]"
            >
              <Input
                aria-label={`Override key ${index + 1}`}
                placeholder="slot key (e.g. topic)"
                value={row.key}
                onChange={(event) =>
                  setOverrides((prev) =>
                    prev.map((item) =>
                      item.id === row.id
                        ? { ...item, key: event.target.value }
                        : item,
                    ),
                  )
                }
              />
              <Input
                aria-label={`Override value ${index + 1}`}
                placeholder="value"
                value={row.value}
                onChange={(event) =>
                  setOverrides((prev) =>
                    prev.map((item) =>
                      item.id === row.id
                        ? { ...item, value: event.target.value }
                        : item,
                    ),
                  )
                }
              />
              <Button
                label="Remove"
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
                disabled={isSaving || overrides.length <= 1}
                onClick={() =>
                  setOverrides((prev) =>
                    prev.length <= 1
                      ? [newOverrideRow()]
                      : prev.filter((item) => item.id !== row.id),
                  )
                }
              />
            </div>
          ))}
        </div>
        <div className="flex justify-between gap-2 pt-1.5">
          <Button
            label="Add row"
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            disabled={isSaving}
            onClick={() => setOverrides((prev) => [...prev, newOverrideRow()])}
          />
          <Button
            label={isSaving ? 'Saving…' : 'Save binding'}
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
            disabled={isLoading || isSaving}
            onClick={() => void handleSave()}
          />
        </div>
      </SettingsRow>
    </SettingsSection>
  );
}
