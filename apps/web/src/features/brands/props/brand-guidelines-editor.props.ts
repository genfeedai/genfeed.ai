export interface BrandGuidelinesEditorProps {
  brandId: string;
  savedText: string;
  onRefreshBrand: () => Promise<unknown> | unknown;
}
