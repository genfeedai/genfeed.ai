/** The card a link shares through Open Graph. */
export interface LinkPreview {
  description: string | null;
  /** Absolute URL of the page's Open Graph image, when it has one. */
  imageUrl: string | null;
  title: string;
  url: string;
}

export interface LinkPreviewResponse {
  /** Null when the page cannot be read or shares no title. */
  preview: LinkPreview | null;
}
