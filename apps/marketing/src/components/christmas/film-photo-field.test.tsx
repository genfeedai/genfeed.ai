import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHOTO_MAX_BYTES } from './christmas-format';
import { FilmPhotoField } from './film-photo-field';

const photoOf = (size: number) => {
  const file = new File(['x'], 'phone.jpg', { type: 'image/jpeg' });
  Object.defineProperty(file, 'size', { value: size });
  return file;
};

/** jsdom decodes no images: stand in for the browser's decoder and canvas. */
function stubImageDecoding() {
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn().mockResolvedValue({ close: vi.fn(), height: 3000, width: 4000 }),
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
    fillRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) =>
    done(new Blob(['small'], { type: 'image/jpeg' })),
  );
}

describe('a film photo over the upload limit', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('is accepted as a smaller JPEG copy', async () => {
    stubImageDecoding();
    URL.createObjectURL = () => 'blob:preview';
    const onChange = vi.fn();
    const onReject = vi.fn();
    render(
      <FilmPhotoField
        locale="en"
        name="Mia"
        photo={undefined}
        onChange={onChange}
        onReject={onReject}
      />,
    );
    fireEvent.change(screen.getByLabelText('Mia'), {
      target: { files: [photoOf(PHOTO_MAX_BYTES + 1)] },
    });
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const [[{ file }]] = onChange.mock.calls;
    expect(file.type).toBe('image/jpeg');
    expect(file.size).toBeLessThanOrEqual(PHOTO_MAX_BYTES);
    expect(onReject).not.toHaveBeenCalled();
  });
});
