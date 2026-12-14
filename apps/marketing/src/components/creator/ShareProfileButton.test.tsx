import { saveDownloadBlob } from '@genfeedai/helpers/media/download/download.helper';
import { fireEvent, render, screen } from '@testing-library/react';
import { preloadButtonTooltip } from '@ui/primitives/button-tooltip';
import { afterEach, expect, it, vi } from 'vitest';
import { copyText } from './copy-text';
import ShareProfileButton from './ShareProfileButton';

vi.mock('./copy-text', () => ({ copyText: vi.fn().mockResolvedValue(true) }));
vi.mock('@genfeedai/helpers/media/download/download.helper', () => ({
  saveDownloadBlob: vi.fn(),
}));

afterEach(() => vi.restoreAllMocks());

it('shares the public URL and downloads the displayed QR as a PNG', async () => {
  await preloadButtonTooltip();
  const url = 'https://genfeed.ai/@shayla';
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  render(<ShareProfileButton handle="shayla" profileUrl={url} />);
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Share profile' }));
  expect(screen.getByText(url)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
  expect(await screen.findByRole('button', { name: 'Copied' })).toBeVisible();
  expect(copyText).toHaveBeenCalledWith(url);
  const qr = await screen.findByRole('img', { name: 'QR code for @shayla' });
  expect(qr).toBeInstanceOf(HTMLCanvasElement);
  const png = new Blob(['qr'], { type: 'image/png' });
  vi.spyOn(qr as HTMLCanvasElement, 'toBlob').mockImplementation(
    (callback, type) => {
      expect(type).toBe('image/png');
      callback(png);
    },
  );
  fireEvent.click(screen.getByRole('button', { name: 'Download QR code' }));
  expect(saveDownloadBlob).toHaveBeenCalledWith(png, 'genfeed-shayla.png');
});
