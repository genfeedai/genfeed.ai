export interface ImageLightboxItem {
  alt: string;
  height?: number;
  src: string;
  width?: number;
}

export interface ImageLightboxProps {
  /** Plain image URLs. For library media with authorized grants use MediaLightbox. */
  items: ImageLightboxItem[];
  /** Slide shown first and, when it changes, the slide to move to. */
  index: number;
  onClose: () => void;
  onIndexChange?: (index: number) => void;
  open: boolean;
}
