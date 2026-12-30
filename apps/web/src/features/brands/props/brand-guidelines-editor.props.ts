type RefreshBrand = () => Promise<unknown> | unknown;

export interface BrandGuidelinesEditorProps {
  brandId: string;
  savedText: string;
  onRefreshBrand: RefreshBrand;
}
