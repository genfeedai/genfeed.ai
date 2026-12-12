'use client';
import { ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import type { ITag } from '@genfeedai/contracts/interfaces';
import { useAuthIdentity } from '@genfeedai/hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import { IngredientsService } from '@genfeedai/services/content/ingredients.service';
import { TagsService } from '@genfeedai/services/content/tags.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { IngredientEndpoints } from '@genfeedai/utils/media/ingredients.util';
import {
  isCollectionFetchReady,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useQuery } from '@tanstack/react-query';
import Card from '@ui/card/Card';
import MetricCard from '@ui/card/metric-card/MetricCard';
import { MetricCardGrid } from '@ui/dashboard/MetricCardGrid';
import Loading from '@ui/loading/default/Loading';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { Plus, Tag } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { resolveLibraryTagColors } from '@/components/tags/library-tag-picker/library-tag-colors.util';
import { LIBRARY_TAGS_QUERY_KEY } from '@/components/tags/library-tag-picker/library-tags-query-key';
import TagsManager from '@/features/ingredients/components/tags/manager/TagsManager';
import type { ExtendedIngredientTabsTagsProps } from '@/features/ingredients/props/ingredient-tabs.props';

export default function IngredientTabsTags({
  ingredient,
  onTagsUpdate,
}: ExtendedIngredientTabsTagsProps) {
  const translate = useTranslations('pages.ingredientTabs');

  const { isSignedIn } = useAuthIdentity();
  const collectionScope = useCollectionScope();
  const { brandId, organizationId } = collectionScope;
  const [tags, setTags] = useState<ITag[]>(ingredient.tags || []);
  const [isUpdating, setIsUpdating] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [isCreatingTag, setIsCreatingTag] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );

  const getTagsService = useAuthedService((token) =>
    TagsService.getInstance(token),
  );

  const getIngredientsService = useAuthedService((token) => {
    return IngredientsService.getInstance(token);
  });

  // The brand's own tags plus organization-wide tags, never another brand's.
  const { data: allTags = [], isLoading } = useQuery({
    queryKey: [
      LIBRARY_TAGS_QUERY_KEY,
      'ingredient-tabs',
      organizationId,
      brandId ?? 'org',
    ],
    queryFn: async () => {
      const service = await getTagsService();
      return service.findLibraryTags({ brandId });
    },
    enabled: !!isSignedIn && isCollectionFetchReady(collectionScope),
  });

  const availableTags = useMemo(() => {
    const currentTagIds = tags.map((t) => t.id);
    return allTags.filter((t) => !currentTagIds.includes(t.id));
  }, [allTags, tags]);

  const handleAddTag = async (tag: ITag) => {
    setIsUpdating(true);
    try {
      const service = await getIngredientsService();
      const updatedTags = [...tags, tag];

      await service.patchTags(
        ingredient.id,
        updatedTags.map((t: ITag) => t.id),
      );

      setTags(updatedTags);
      // availableTags is derived from allTags via useMemo, no manual update needed

      onTagsUpdate?.(updatedTags);
      notificationsService.success(`Tag "${tag.label}" added`);
      setIsUpdating(false);
    } catch (error) {
      logger.error('Failed to add tag', error);
      notificationsService.error('Failed to add tag');
      setIsUpdating(false);
    }
  };

  const handleRemoveTag = async (tagId: string) => {
    setIsUpdating(true);
    try {
      const service = await getIngredientsService();
      const updatedTags = tags.filter((t) => t.id !== tagId);

      await service.patchTags(
        ingredient.id,
        updatedTags.map((t: ITag) => t.id),
      );

      setTags(updatedTags);
      // availableTags is derived from allTags via useMemo, no manual update needed

      onTagsUpdate?.(updatedTags);
      notificationsService.success('Tag removed');
      setIsUpdating(false);
    } catch (error) {
      logger.error('Failed to remove tag', error);
      notificationsService.error('Failed to remove tag');
      setIsUpdating(false);
    }
  };

  const handleCreateTag = async () => {
    if (!newTagName.trim()) {
      return;
    }

    setIsCreatingTag(true);
    try {
      const service = await getTagsService();
      const tag: ITag = await service.post({
        label: newTagName.trim(),
      });

      // Add the new tag immediately
      await handleAddTag(tag);
      setNewTagName('');

      notificationsService.success(`Tag "${tag.label}" created and added`);
      setIsCreatingTag(false);
    } catch (error) {
      logger.error('Failed to create tag', error);
      notificationsService.error('Failed to create tag');
      setIsCreatingTag(false);
    }
  };

  const filteredAvailableTags = availableTags.filter((tag) =>
    tag.label.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  return (
    <div className="space-y-4">
      {/* Current Tags */}
      <Card>
        <h3 className="text-lg font-semibold mb-4">
          {translate('currentTags')}
        </h3>

        {tags.length === 0 ? (
          <p className="text-muted-foreground text-center py-4">
            {translate('noTagsAssigned')}
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {tags.map((tag) => (
              <Badge
                casing="normal"
                colors={resolveLibraryTagColors(tag) ?? undefined}
                icon={<Tag />}
                isRemoveDisabled={isUpdating}
                key={tag.id}
                onRemove={() => handleRemoveTag(tag.id)}
                removeLabel={`Remove tag ${tag.label}`}
                size="lg"
                variant={resolveLibraryTagColors(tag) ? 'custom' : 'secondary'}
              >
                {tag.label}
              </Badge>
            ))}
          </div>
        )}
      </Card>

      {/* TagsManager - Moved below the information */}
      <TagsManager
        isReadOnly={isUpdating}
        ingredient={ingredient}
        ingredientCategory={IngredientEndpoints.getEndpointFromTypeOrPath(
          ingredient.category,
        )}
        onTagsChange={(updatedTags: Array<ITag | string>) => {
          // Update local state to reflect the changes
          setTags(updatedTags as ITag[]);
          onTagsUpdate?.(updatedTags as ITag[]);
        }}
      />

      {/* Add Tags Section */}
      <Card>
        <h3 className="text-lg font-semibold mb-4">{translate('addTags')}</h3>

        {/* Create New Tag */}
        <div className="mb-4 flex flex-col gap-1.5">
          <Label htmlFor="ingredient-tabs-new-tag-name">
            {translate('createNewTag')}
          </Label>
          <div className="flex gap-2">
            <Input
              id="ingredient-tabs-new-tag-name"
              type="text"
              placeholder={translate('enterTagName')}
              className="flex-1"
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleCreateTag()}
              disabled={isCreatingTag}
            />

            <Button
              label={isCreatingTag ? 'Creating…' : 'Create'}
              onClick={handleCreateTag}
              isLoading={isCreatingTag}
              isDisabled={!newTagName.trim()}
              variant={ButtonVariant.DEFAULT}
              icon={<Plus className="text-lg" />}
            />
          </div>
        </div>

        <div className="flex items-center gap-4 my-4">
          <div className="flex-1 h-px bg-border" />
          <span className="text-sm text-foreground/60">{translate('or')}</span>
          <div className="flex-1 h-px bg-border" />
        </div>

        {/* Search Existing Tags */}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ingredient-tabs-search-tags">
            {translate('selectExistingTags')}
          </Label>
          <Input
            id="ingredient-tabs-search-tags"
            type="text"
            placeholder={translate('searchTags')}
            className="mb-3"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />

          <div className="max-h-64 overflow-y-auto">
            {isLoading ? (
              <Loading
                className="py-4"
                layout="block"
                size={ComponentSize.MD}
                tone="current"
              />
            ) : filteredAvailableTags.length === 0 ? (
              <EmptyState
                title={
                  searchQuery ? 'No matching tags found' : 'No available tags'
                }
              />
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                {filteredAvailableTags.map((tag) => (
                  <Button
                    key={tag.id}
                    withWrapper={false}
                    variant={ButtonVariant.UNSTYLED}
                    onClick={() => handleAddTag(tag)}
                    isDisabled={isUpdating}
                    className="inline-flex items-center justify-start gap-2 px-3 h-8 text-sm bg-muted text-foreground border"
                    style={{
                      borderColor: tag.backgroundColor || 'hsl(var(--muted))',
                      color: tag.textColor || 'hsl(var(--muted-foreground))',
                    }}
                    ariaLabel={`Add tag ${tag.label}`}
                  >
                    <Tag className="size-3.5" />
                    <span className="truncate">{tag.label}</span>
                    <Plus className="text-sm ml-auto" />
                  </Button>
                ))}
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* Tag Statistics */}
      <Card>
        <h3 className="text-lg font-semibold mb-4">
          {translate('tagStatistics')}
        </h3>
        <MetricCardGrid columns={4}>
          <MetricCard
            appearance="inset"
            label={translate('totalTags')}
            size="sm"
            value={tags.length}
          />
          <MetricCard
            appearance="inset"
            label={translate('available')}
            size="sm"
            value={availableTags.length}
          />
          <MetricCard
            appearance="inset"
            label={translate('categories')}
            size="sm"
            value={new Set(tags.map((t) => t.category)).size}
          />
          <MetricCard
            appearance="inset"
            label={translate('mostUsed')}
            size="sm"
            value={tags[0]?.label || '-'}
          />
        </MetricCardGrid>
      </Card>
    </div>
  );
}
