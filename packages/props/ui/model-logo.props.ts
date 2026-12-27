export interface ModelLogoProps {
  /** The maker's brand slug, from `extractMakerFromKey`. */
  maker: string;
  size?: 'lg' | 'md' | 'sm' | 'xl' | 'xs' | '2xs';
  /** The model's cover, shown in place of the logo once it loads. */
  src?: string;
}
