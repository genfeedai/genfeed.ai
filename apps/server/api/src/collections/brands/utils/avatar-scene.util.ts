import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { traced } from '@libs/tracing/traced';
import { BadRequestException } from '@nestjs/common';
import type { UpdateBrandAgentConfigDto } from '../dto/update-brand-agent-config.dto';

type Scene = { presenter: string; ingredientId: string };

export const applyAvatarSceneChange = traced(
  'applyAvatarSceneChange',
  async (
    prisma: Pick<PrismaService, 'ingredient'>,
    organizationId: string,
    brandId: string,
    stored: unknown,
    {
      presenter,
      ingredientId,
      action,
    }: NonNullable<UpdateBrandAgentConfigDto['avatarSceneChange']>,
  ): Promise<Scene[]> => {
    const scenes: Scene[] = Array.isArray(stored) ? stored : [];
    const others = scenes.filter(
      (scene) =>
        scene.presenter !== presenter || scene.ingredientId !== ingredientId,
    );
    if (action === 'remove') return others;
    const image = await prisma.ingredient.findFirst({
      where: {
        id: ingredientId,
        organizationId,
        brandId,
        isDeleted: false,
        category: 'IMAGE',
        status: { in: ['GENERATED', 'UPLOADED', 'VALIDATED'] },
      },
      select: { id: true },
    });
    if (!image)
      throw new BadRequestException(
        'Choose an available image from this brand.',
      );
    if (others.length >= 500)
      throw new BadRequestException('Remove a scene before adding another.');
    return [...others, { presenter, ingredientId }];
  },
);
