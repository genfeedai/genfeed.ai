import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { OrganizationLogoService } from '@api/collections/organizations/services/organization-logo.service';
import { CharacterImageInspectionController } from '@api/collections/personas/controllers/character-image-inspection.controller';
import { CharacterLifecycleController } from '@api/collections/personas/controllers/character-lifecycle.controller';
import { PersonaGrantsController } from '@api/collections/personas/controllers/persona-grants.controller';
import { PersonaReferencesController } from '@api/collections/personas/controllers/persona-references.controller';
import { PersonasController } from '@api/collections/personas/controllers/personas.controller';
import { PersonasContentController } from '@api/collections/personas/controllers/personas-content.controller';
import { PersonasCoreModule } from '@api/collections/personas/personas-core.module';
import { CharacterImageInspectionService } from '@api/collections/personas/services/character-image-inspection.service';
import { CharacterLifecycleService } from '@api/collections/personas/services/character-lifecycle.service';
import { CharacterOwnershipService } from '@api/collections/personas/services/character-ownership.service';
import { PersonaGrantsService } from '@api/collections/personas/services/persona-grants.service';
import { PostsModule } from '@api/collections/posts/posts.module';
import { OpenRouterModule } from '@api/services/integrations/openrouter/openrouter.module';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
import { PersonaContentModule } from '@api/services/persona-content/persona-content.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [
    PersonaGrantsController,
    PersonaReferencesController,
    CharacterLifecycleController,
    PersonasController,
    PersonasContentController,
    CharacterImageInspectionController,
  ],
  exports: [PersonasCoreModule],
  imports: [
    BrandAccessModule,
    MediaUrlsModule,
    PersonasCoreModule,
    PersonaContentModule,
    PostsModule,
    OpenRouterModule,
  ],
  providers: [
    CharacterImageInspectionService,
    CharacterLifecycleService,
    CharacterOwnershipService,
    OrganizationLogoService,
    PersonaGrantsService,
  ],
})
export class PersonasModule {}
