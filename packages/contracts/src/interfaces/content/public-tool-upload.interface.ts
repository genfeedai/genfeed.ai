/** Where a website visitor sends a video, and the token that names it after. */
export interface IPublicToolUpload {
  readonly expiresIn: number;
  readonly id: string;
  readonly uploadToken: string;
  readonly uploadUrl: string;
}
