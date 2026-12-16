import {
  FONT_FAMILY_METADATA,
  FontFamily,
} from '@genfeedai/contracts/enums/font.enum';
import { cancelRender, continueRender, delayRender } from 'remotion';
import anton from '../../public/assets/fonts/anton.ttf';
import archivoBlack from '../../public/assets/fonts/archivo-black.ttf';
import bangers from '../../public/assets/fonts/bangers.ttf';
import bebasNeue from '../../public/assets/fonts/bebas-neue.ttf';
import dmSans from '../../public/assets/fonts/dm-sans.ttf';
import dmSansBold from '../../public/assets/fonts/dm-sans-bold.ttf';
import fraunces from '../../public/assets/fonts/fraunces.ttf';
import interBold from '../../public/assets/fonts/inter-bold.ttf';
import montserratBlack from '../../public/assets/fonts/montserrat-black.ttf';
import montserratBold from '../../public/assets/fonts/montserrat-bold.ttf';
import montserratRegular from '../../public/assets/fonts/montserrat-regular.ttf';
import poppinsBold from '../../public/assets/fonts/poppins-bold.ttf';
import spaceGroteskBold from '../../public/assets/fonts/space-grotesk-bold.ttf';

const FONT_URLS: Record<FontFamily, string> = {
  [FontFamily.ANTON]: anton,
  [FontFamily.ARCHIVO_BLACK]: archivoBlack,
  [FontFamily.BANGERS]: bangers,
  [FontFamily.BEBAS_NEUE]: bebasNeue,
  [FontFamily.DM_SANS]: dmSans,
  [FontFamily.DM_SANS_BOLD]: dmSansBold,
  [FontFamily.FRAUNCES]: fraunces,
  [FontFamily.INTER_BOLD]: interBold,
  [FontFamily.MONTSERRAT_BLACK]: montserratBlack,
  [FontFamily.MONTSERRAT_BOLD]: montserratBold,
  [FontFamily.MONTSERRAT_REGULAR]: montserratRegular,
  [FontFamily.POPPINS_BOLD]: poppinsBold,
  [FontFamily.SPACE_GROTESK_BOLD]: spaceGroteskBold,
};

/**
 * Registers every shipped font under the CSS names the web preview uses, and
 * holds the first frame until they are ready. Without this the renderer falls
 * back to a system font and the export stops matching the preview.
 */
export function loadEditorFonts(): void {
  const handle = delayRender('Loading editor fonts');
  Promise.all(
    Object.values(FontFamily).map(async (font) => {
      const { cssFamily, cssWeight } = FONT_FAMILY_METADATA[font];
      const face = new FontFace(cssFamily, `url(${FONT_URLS[font]})`, {
        weight: String(cssWeight),
      });
      document.fonts.add(await face.load());
    }),
  )
    .then(() => continueRender(handle))
    .catch((error: unknown) => cancelRender(error));
}
