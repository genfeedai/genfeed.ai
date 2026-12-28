'use client';

import { isSelfHostedDeployment } from '@genfeedai/config/deployment';
import { ButtonSize, ButtonVariant, MemberRole } from '@genfeedai/contracts';
import { hasAllBrandAccess } from '@genfeedai/contracts/constants';
import { formatDate } from '@helpers/formatting/date/date.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { OrganizationsService } from '@services/organization/organizations.service';
import TableRowSummary from '@ui/display/table/TableRowSummary';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import { Form } from '@ui/primitives/form';
import { InlineMessage } from '@ui/primitives/inline-message';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { getApiErrorMessage } from '@utils/error/error-handler.util';
import { Pencil } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { UnsavedChanges } from '@/features/settings/components/UnsavedChanges';
import type { MemberDetailsProps } from '@/features/settings/props/members-list.props';
import { getMemberBrandAccess } from './member-brand-access';

export default function MemberDetails({
  member,
  organizationId,
  actorRole,
  brands,
  roles,
  isLoadingRoles,
  rolesError,
  onLoadRoles,
  onUpdated,
  onAssignBrands,
}: MemberDetailsProps) {
  const t = useTranslations('pages.settings.members.inlineEdit');
  const [isEditing, setIsEditing] = useState(false);
  const [roleId, setRoleId] = useState(member.roleId);
  const [brandIds, setBrandIds] = useState(
    () => member.brands?.map((brand) => brand.id) ?? [],
  );
  const [isActive, setIsActive] = useState(member.isActive);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const saving = useRef(false);
  const getService = useAuthedService((token: string) =>
    OrganizationsService.getInstance(token),
  );
  const targetRole = member.role?.key ?? member.roleKey;
  const canEdit =
    actorRole === MemberRole.OWNER ||
    (actorRole === MemberRole.ADMIN && targetRole !== MemberRole.OWNER);
  const availableRoles = roles.filter(
    (role) =>
      Object.values(MemberRole).some((key) => key === role.key) &&
      (actorRole === MemberRole.OWNER || role.key !== MemberRole.OWNER),
  );
  const selectedRole = roles.find((role) => role.id === roleId);
  const brandAccess = getMemberBrandAccess(member, actorRole);
  const brandHint = isSelfHostedDeployment()
    ? t('selfHostedBrandsHint')
    : hasAllBrandAccess(selectedRole?.key)
      ? t('allBrandsHint')
      : t('brandSelectionHint');
  // Keep assignments that aren't present in the current context rather than silently dropping them.
  const brandOptions = [
    ...brands,
    ...(member.brands ?? []).filter(
      (assigned) => !brands.some((brand) => brand.id === assigned.id),
    ),
  ];

  async function save() {
    if (saving.current || !canEdit) return;
    saving.current = true;
    setIsSaving(true);
    setError(null);
    try {
      const service = await getService();
      const updated = await service.updateOrganizationMember(
        organizationId,
        member.id,
        { roleId, brandIds, isActive },
      );
      onUpdated(updated);
      setIsEditing(false);
      setNotice(t('saved'));
    } catch (error) {
      setError(getApiErrorMessage(error, t('saveFailed')));
    } finally {
      saving.current = false;
      setIsSaving(false);
    }
  }

  return (
    <Form
      spacing="none"
      aria-label={t('editMember')}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <UnsavedChanges isDirty={isEditing} />
      <TableRowSummary
        facts={[
          {
            id: 'email',
            label: t('email'),
            value: member.userEmail ?? member.user?.email,
          },
          {
            id: 'role',
            label: t('role'),
            value: isEditing ? (
              <div className="space-y-2">
                <Select
                  value={roleId}
                  onValueChange={setRoleId}
                  disabled={isSaving || isLoadingRoles || !!rolesError}
                >
                  <SelectTrigger aria-label={t('role')}>
                    <SelectValue placeholder={t('selectRole')} />
                  </SelectTrigger>
                  <SelectContent>
                    {availableRoles.map((role) => (
                      <SelectItem key={role.id} value={role.id}>
                        {role.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {isLoadingRoles ? (
                  <InlineMessage tone="muted">
                    {t('loadingRoles')}
                  </InlineMessage>
                ) : null}
                {rolesError ? (
                  <>
                    <InlineMessage tone="error">{rolesError}</InlineMessage>
                    <Button
                      label={t('retryRoles')}
                      variant={ButtonVariant.SECONDARY}
                      onClick={onLoadRoles}
                    />
                  </>
                ) : null}
              </div>
            ) : (
              (member.roleLabel ?? member.role?.label ?? member.roleKey)
            ),
          },
          {
            id: 'brands',
            label: t('brands'),
            value: isEditing ? (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">{brandHint}</p>
                <div className="max-h-64 space-y-2 overflow-y-auto">
                  {brandOptions.map((brand) => (
                    <Checkbox
                      key={brand.id}
                      label={brand.label}
                      isChecked={brandIds.includes(brand.id)}
                      isDisabled={isSaving}
                      onCheckedChange={(checked) =>
                        setBrandIds((current) =>
                          checked === true
                            ? [...current, brand.id]
                            : current.filter((id) => id !== brand.id),
                        )
                      }
                    />
                  ))}
                </div>
              </div>
            ) : brandAccess === 'all' ? (
              t('allBrands')
            ) : brandAccess === 'assigned' ? (
              member.brands?.map((brand) => brand.label).join(', ')
            ) : brandAccess === 'none' ? (
              <span className="inline-flex flex-wrap items-center gap-2">
                {t('noBrands')}
                {canEdit ? (
                  <Button
                    label={t('assignBrands')}
                    size={ButtonSize.INLINE}
                    variant={ButtonVariant.LINK}
                    withWrapper={false}
                    onClick={() => onAssignBrands(member)}
                  />
                ) : null}
              </span>
            ) : undefined,
          },
          {
            id: 'active',
            label: t('status'),
            value: isEditing ? (
              <Checkbox
                label={t('activeMember')}
                isChecked={isActive}
                isDisabled={isSaving}
                onCheckedChange={(checked) => setIsActive(checked === true)}
              />
            ) : member.isActive ? (
              t('active')
            ) : (
              t('inactive')
            ),
          },
          {
            id: 'joined',
            label: t('joined'),
            value: member.createdAt ? formatDate(member.createdAt) : undefined,
          },
        ]}
      >
        {isEditing ? (
          <>
            {error ? <InlineMessage tone="error">{error}</InlineMessage> : null}
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                label={t('save')}
                isLoading={isSaving}
                isDisabled={
                  isSaving ||
                  isLoadingRoles ||
                  !!rolesError ||
                  !availableRoles.some((role) => role.id === roleId)
                }
              />
              <Button
                label={t('cancel')}
                variant={ButtonVariant.SECONDARY}
                isDisabled={isSaving}
                onClick={() => {
                  setIsEditing(false);
                  setError(null);
                }}
              />
            </div>
          </>
        ) : (
          <>
            {notice ? (
              <InlineMessage tone="muted">{notice}</InlineMessage>
            ) : null}
            {canEdit ? (
              <Button
                label={t('editMember')}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
                icon={<Pencil className="size-3.5" />}
                onClick={() => {
                  setRoleId(member.roleId);
                  setBrandIds(member.brands?.map((brand) => brand.id) ?? []);
                  setIsActive(member.isActive);
                  setError(null);
                  setNotice(null);
                  setIsEditing(true);
                  onLoadRoles();
                }}
              />
            ) : null}
          </>
        )}
      </TableRowSummary>
    </Form>
  );
}
