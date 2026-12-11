import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import process from 'node:process';
import { isCloudDeployment } from '@genfeedai/config';
import {
  B2B_MEDIA_CRAFT_HARNESS_PACK,
  BRAND_FIDELITY_HARNESS_PACK,
  CORE_CONTENT_HARNESS_PACK,
  type ComposeContentHarnessBriefOptions,
  type ContentHarnessActivationReport,
  type ContentHarnessBrief,
  type ContentHarnessContribution,
  type ContentHarnessInput,
  type ContentHarnessPack,
  type ContentHarnessPackActivation,
  ContentHarnessRegistry,
  composeContentHarnessBrief,
  INSTAGRAM_PLATFORM_HARNESS_PACK,
  isContentHarnessPack,
  LINKEDIN_PLATFORM_HARNESS_PACK,
  TIKTOK_PLATFORM_HARNESS_PACK,
  UGC_REALISM_HARNESS_PACK,
  VIRAL_PSYCHOLOGY_HARNESS_PACK,
  X_PLATFORM_HARNESS_PACK,
  YOUTUBE_PLATFORM_HARNESS_PACK,
} from '@genfeedai/harness';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, type OnModuleInit } from '@nestjs/common';

type PackModule = {
  CONTENT_HARNESS_PACK?: unknown;
  default?: unknown;
};

type PackageJsonName = {
  name?: unknown;
};

type RuntimeRequireContext = {
  require: NodeJS.Require;
};

type RegistryLoad = {
  activation: ContentHarnessActivationReport;
  registry: ContentHarnessRegistry;
};

const API_PACKAGE_NAME = '@genfeedai/api';

function runtimeRequireModule(
  requireFn: NodeJS.Require,
  specifier: string,
): PackModule {
  return Reflect.apply(requireFn, undefined, [specifier]) as PackModule;
}

function isApiPackageJsonPath(packageJsonPath: string): boolean {
  if (!existsSync(packageJsonPath)) {
    return false;
  }

  try {
    const packageJson = JSON.parse(
      readFileSync(packageJsonPath, 'utf8'),
    ) as PackageJsonName;

    return packageJson.name === API_PACKAGE_NAME;
  } catch {
    return false;
  }
}

function findApiPackageJsonPath(): string | null {
  const candidates = [
    resolve(process.cwd(), 'api/package.json'),
    resolve(process.cwd(), 'apps/server/api/package.json'),
    resolve(process.cwd(), 'package.json'),
  ];

  return candidates.find(isApiPackageJsonPath) ?? null;
}

function createRuntimeRequireContext(): RuntimeRequireContext {
  const packageJsonPath = findApiPackageJsonPath();

  return {
    require: createRequire(packageJsonPath ?? import.meta.url),
  };
}

function isModuleResolutionError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  const code = (error as NodeJS.ErrnoException).code;

  return code === 'MODULE_NOT_FOUND' || code === 'ERR_MODULE_NOT_FOUND';
}

function resolveModuleSpecifier(
  requireFn: NodeJS.Require,
  specifier: string,
): string | null {
  try {
    return requireFn.resolve(specifier);
  } catch (error: unknown) {
    if (isModuleResolutionError(error)) {
      return null;
    }

    throw error;
  }
}

@Traced()
@Injectable()
export class ContentHarnessService implements OnModuleInit {
  private readonly constructorName = String(this.constructor.name);
  private packLoadPromise: Promise<RegistryLoad> | null = null;
  private readonly runtimeRequireContext = createRuntimeRequireContext();

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.getRegistryLoad();
  }

  async composeBrief(
    input: ContentHarnessInput,
    options?: ComposeContentHarnessBriefOptions,
  ): Promise<ContentHarnessBrief> {
    const registry = await this.getRegistry();
    return await composeContentHarnessBrief(registry, input, options);
  }

  async composeBriefLayers(
    input: ContentHarnessInput,
  ): Promise<
    ReadonlyArray<
      readonly [
        Pick<ContentHarnessPack, 'id' | 'version'>,
        ContentHarnessContribution,
      ]
    >
  > {
    const registry = await this.getRegistry();
    const packs = registry.list();
    const layers: Array<
      readonly [
        Pick<ContentHarnessPack, 'id' | 'version'>,
        ContentHarnessContribution,
      ]
    > = [];
    for (const pack of packs) {
      const metadata = { id: pack.id, version: pack.version };
      const contribution = pack.contribute ? await pack.contribute(input) : {};
      layers.push([metadata, contribution]);
    }
    return layers;
  }

  async listLoadedPackVersions(): Promise<
    Array<{ id: string; version: string }>
  > {
    const registry = await this.getRegistry();
    return registry.list().map(({ id, version }) => ({ id, version }));
  }

  async listLoadedPackIds(): Promise<string[]> {
    const registry = await this.getRegistry();
    return registry.list().map((pack) => pack.id);
  }

  /**
   * Operator diagnostic: which configured external packs actually loaded.
   * Built-in fallback never counts as an activated external pack.
   */
  async getActivationReport(): Promise<ContentHarnessActivationReport> {
    const { activation } = await this.getRegistryLoad();
    return activation;
  }

  private async getRegistry(): Promise<ContentHarnessRegistry> {
    const { registry } = await this.getRegistryLoad();
    return registry;
  }

  private async getRegistryLoad(): Promise<RegistryLoad> {
    if (!this.packLoadPromise) {
      this.packLoadPromise = this.loadRegistry();
    }

    return await this.packLoadPromise;
  }

  private async loadRegistry(): Promise<RegistryLoad> {
    const registry = new ContentHarnessRegistry();
    registry.registerPack(CORE_CONTENT_HARNESS_PACK);
    // X/Twitter craft rules from open-source ranking signals (no-op off-platform).
    registry.registerPack(X_PLATFORM_HARNESS_PACK);
    // Copy-only platform packs; each is a no-op off its own platform.
    registry.registerPack(LINKEDIN_PLATFORM_HARNESS_PACK);
    registry.registerPack(INSTAGRAM_PLATFORM_HARNESS_PACK);
    registry.registerPack(TIKTOK_PLATFORM_HARNESS_PACK);
    registry.registerPack(YOUTUBE_PLATFORM_HARNESS_PACK);
    // Stricter brand-fidelity / anti-genericity directives.
    registry.registerPack(BRAND_FIDELITY_HARNESS_PACK);
    // Demand -> hook -> retention -> conversion craft layer (platform-agnostic).
    // Copy-only: persuasion rules must never reach image/video/audio prompts.
    registry.registerPack({
      ...VIRAL_PSYCHOLOGY_HARNESS_PACK,
      surfaces: ['copy'],
    });
    // Media-only (`surfaces: ['media']`): business-software image/video craft.
    registry.registerPack(B2B_MEDIA_CRAFT_HARNESS_PACK);
    // Media-only: phone-clip realism and a ban list of polished defaults for UGC video.
    registry.registerPack(UGC_REALISM_HARNESS_PACK);
    const builtInPackIds = registry.list().map((pack) => pack.id);

    const external: ContentHarnessPackActivation[] = [];
    for (const specifier of this.getExternalPackSpecifiers()) {
      const result = this.loadPackFromModuleSpecifier(specifier);
      external.push(result.activation);
      if (result.pack) {
        registry.registerPack(result.pack);
      }
    }

    const activation: ContentHarnessActivationReport = {
      builtInPackIds,
      external,
      loadedPackIds: registry.list().map((pack) => pack.id),
    };

    const failures = external.filter((item) => item.state !== 'loaded');
    if (failures.length > 0) {
      this.logger.warn(
        `${this.constructorName} configured content harness packs failed activation`,
        {
          external: failures.map(({ specifier, state }) => ({
            specifier,
            state,
          })),
        },
      );
      throw new Error(
        'Configured content harness packs failed activation; refusing to start with fallback packs.',
      );
    }

    this.logger.log(`${this.constructorName} loaded content harness packs`, {
      external,
      packIds: activation.loadedPackIds,
      packs: registry.list().map(({ id, version }) => ({ id, version })),
    });

    return { activation, registry };
  }

  private getExternalPackSpecifiers(): string[] {
    const value = this.configService.get('CONTENT_HARNESS_PACKAGES');
    if (!value) {
      return [];
    }

    const specifiers = value
      .split(',')
      .map((item) => item.trim())
      .filter(
        (item, index, array) =>
          item.length > 0 && array.indexOf(item) === index,
      );
    if (specifiers.length === 0)
      throw new Error(
        'CONTENT_HARNESS_PACKAGES must name at least one package when configured.',
      );
    return specifiers;
  }

  private loadPackFromModuleSpecifier(specifier: string): {
    activation: ContentHarnessPackActivation;
    pack: ContentHarnessPack | null;
  } {
    let resolvedSpecifier: string | null;
    try {
      resolvedSpecifier = resolveModuleSpecifier(
        this.runtimeRequireContext.require,
        specifier,
      );
    } catch (error: unknown) {
      return this.failedActivation(specifier, 'load_failed', error);
    }

    if (!resolvedSpecifier) {
      return this.failedActivation(specifier, 'unresolvable');
    }

    try {
      const imported = runtimeRequireModule(
        this.runtimeRequireContext.require,
        resolvedSpecifier,
      );
      const candidate = isContentHarnessPack(imported.default)
        ? imported.default
        : imported.CONTENT_HARNESS_PACK;

      if (!isContentHarnessPack(candidate)) {
        return this.failedActivation(specifier, 'invalid');
      }

      // A private pack is the hosted service's own. A self-hosted build would
      // hand its text to whoever runs the server, so it refuses to start.
      if (candidate.isPrivate && !isCloudDeployment()) {
        return this.failedActivation(
          specifier,
          'invalid',
          new Error(
            'A private harness pack cannot load in a self-hosted build.',
          ),
        );
      }

      return {
        activation: {
          packId: candidate.id,
          packVersion: candidate.version,
          specifier,
          state: 'loaded',
        },
        pack: candidate,
      };
    } catch (error: unknown) {
      return this.failedActivation(specifier, 'load_failed', error);
    }
  }

  private failedActivation(
    specifier: string,
    state: Exclude<ContentHarnessPackActivation['state'], 'loaded'>,
    error?: unknown,
  ): { activation: ContentHarnessPackActivation; pack: null } {
    return {
      activation: {
        ...(error
          ? { error: error instanceof Error ? error.message : 'Unknown error' }
          : {}),
        specifier,
        state,
      },
      pack: null,
    };
  }
}
