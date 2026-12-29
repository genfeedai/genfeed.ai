import { Role } from '@genfeedai/models/auth/role.model';
import { Caption } from '@genfeedai/models/content/caption.model';
import { Folder } from '@genfeedai/models/content/folder.model';
import { ElementBlacklist } from '@genfeedai/models/elements/blacklist.model';
import { ElementCamera } from '@genfeedai/models/elements/camera.model';
import { ElementCameraMovement } from '@genfeedai/models/elements/camera-movement.model';
import { FontFamily } from '@genfeedai/models/elements/font-family.model';
import { ElementLens } from '@genfeedai/models/elements/lens.model';
import { ElementLighting } from '@genfeedai/models/elements/lighting.model';
import { ElementMood } from '@genfeedai/models/elements/mood.model';
import { ElementScene } from '@genfeedai/models/elements/scene.model';
import { ElementStyle } from '@genfeedai/models/elements/style.model';
import { GIF } from '@genfeedai/models/ingredients/gif.model';
import { Sound } from '@genfeedai/models/ingredients/sound.model';
import { Link } from '@genfeedai/models/social/link.model';
import { resourceDocument } from '@services/__mocks__/http.mock';
import { CaptionsService } from '@services/content/captions.service';
import { FoldersService } from '@services/content/folders.service';
import { BlacklistsService } from '@services/elements/blacklists.service';
import { CameraMovementsService } from '@services/elements/camera-movements.service';
import { CamerasService } from '@services/elements/cameras.service';
import { FontFamiliesService } from '@services/elements/font-families.service';
import { LensesService } from '@services/elements/lenses.service';
import { LightingsService } from '@services/elements/lightings.service';
import { MoodsService } from '@services/elements/moods.service';
import { ScenesService } from '@services/elements/scenes.service';
import { SoundsService } from '@services/elements/sounds.service';
import { StylesService } from '@services/elements/styles.service';
import { GIFsService } from '@services/ingredients/gifs.service';
import { RolesService } from '@services/organization/roles.service';
import { LinksService } from '@services/social/links.service';
import axios, { type InternalAxiosRequestConfig } from 'axios';
import { describe, expect, it } from 'vitest';

interface ReadableService {
  findOne: (id: string) => Promise<unknown>;
}

/**
 * Services that add nothing to `BaseService` but an endpoint and a model.
 * Paths are written out: comparing against `API_ENDPOINTS` would pass for a
 * constant that points at the wrong route.
 */
const services: Array<
  [
    string,
    new (token: string) => ReadableService,
    new (partial: never) => object,
  ]
> = [
  ['/captions', CaptionsService, Caption],
  ['/elements/blacklists', BlacklistsService, ElementBlacklist],
  ['/elements/camera-movements', CameraMovementsService, ElementCameraMovement],
  ['/elements/cameras', CamerasService, ElementCamera],
  ['/elements/lenses', LensesService, ElementLens],
  ['/elements/lightings', LightingsService, ElementLighting],
  ['/elements/moods', MoodsService, ElementMood],
  ['/elements/scenes', ScenesService, ElementScene],
  ['/elements/sounds', SoundsService, Sound],
  ['/elements/styles', StylesService, ElementStyle],
  ['/folders', FoldersService, Folder],
  ['/font-families', FontFamiliesService, FontFamily],
  ['/gifs', GIFsService, GIF],
  ['/links', LinksService, Link],
  ['/roles', RolesService, Role],
];

describe('endpoint and model of the plain data services', () => {
  it.each(services)(
    'reads %s as its own model',
    async (path, Service, Model) => {
      const service = new Service('endpoint-token');
      const requested: string[] = [];
      const { instance } = service as unknown as {
        instance: { defaults: { adapter: unknown } };
      };
      instance.defaults.adapter = async (
        config: InternalAxiosRequestConfig,
      ) => {
        requested.push(new URL(axios.getUri(config), 'http://api').pathname);
        return {
          config,
          data: resourceDocument({ label: 'Stored' }, { id: 'record-1' }),
          headers: {},
          status: 200,
          statusText: 'OK',
        };
      };

      const record = await service.findOne('record-1');

      expect(requested).toHaveLength(1);
      expect(requested[0]).toMatch(new RegExp(`^(/v1)?${path}/record-1$`));
      expect(record).toBeInstanceOf(Model);
      expect(record).toMatchObject({ id: 'record-1', label: 'Stored' });
    },
  );
});
