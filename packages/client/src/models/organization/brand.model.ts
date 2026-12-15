import { BaseEntity } from '@genfeedai/client/models/base/base-entity.model';
import type { AssetScope } from '@genfeedai/contracts';
import type {
  IAsset,
  IBrand,
  IBrandAgentConfig,
  ICredential,
  ILink,
  IOrganization,
  IPublicBrandSocial,
  IUser,
} from '@genfeedai/contracts/interfaces';

export class Brand extends BaseEntity implements IBrand {
  declare public user: IUser;
  declare public organization: IOrganization;
  declare public credentials: ICredential[];
  declare public links: ILink[];
  declare public logo?: IAsset;
  declare public banner?: IAsset;
  declare public logos?: IAsset[];
  declare public banners?: IAsset[];
  declare public references?: IAsset[];
  declare public watermarkText?: string | null;
  declare public watermarkLogoId?: string | null;
  declare public watermarkOpacity?: number;
  declare public watermarkPosition?: IBrand['watermarkPosition'];
  declare public watermarkLightLogoId?: string | null;
  declare public watermarkLiveLogoId?: string | null;
  declare public watermarkSizeRatio?: number | null;
  declare public watermarkInsetXRatio?: number | null;
  declare public watermarkInsetYRatio?: number | null;
  declare public endCardAssetId?: string | null;
  declare public endCardDurationSeconds?: number;
  declare public isEndCardEnabled?: boolean;
  declare public lutFileName?: string | null;
  declare public isLutEnabled?: boolean;
  declare public slug: string;
  declare public label: string;
  declare public description: string;
  declare public website?: string;
  declare public location?: string;
  declare public views?: number;
  declare public followers?: number;
  declare public following?: number;
  declare public fontFamily: string;
  declare public primaryColor: string;
  declare public secondaryColor: string;
  declare public backgroundColor: string;
  declare public text?: string;
  declare public scope: AssetScope;
  declare public isVerified: boolean;
  declare public isActive: boolean;
  declare public isDefault: boolean;
  declare public isFleetEnabled: boolean;
  declare public isPublicAnalyticsEnabled?: boolean;
  declare public isHighlighted?: boolean;
  declare public socials?: IPublicBrandSocial[];
  declare public defaultImageModel?: string;
  declare public defaultImageToVideoModel?: string;
  declare public defaultVideoModel?: string;
  declare public agentConfig?: IBrandAgentConfig;

  constructor(data: Partial<IBrand> = {}) {
    super(data);
  }
}
