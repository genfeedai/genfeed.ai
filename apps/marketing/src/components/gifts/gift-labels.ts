import type { GiftLocale } from '@data/gift-paths';

export const languageNames: Record<GiftLocale, string> = {
  en: 'English',
  fr: 'Français',
  de: 'Deutsch',
  es: 'Español',
  he: 'עברית',
  hi: 'हिन्दी',
  ar: 'العربية',
  ta: 'தமிழ்',
};

export interface GiftLabels {
  example: string;
  /** Home headline and introduction, unless the content brings its own. */
  homeTitle: string;
  homeIntro: string;
  comingUp: string;
  moreOccasions: string;
  /** Heading over the recipient cards. */
  whoFor: string;
  /** Button down to the recipient cards. */
  choosePerson: string;
  allGifts: string;
  languages: string;
  /** Names the slider between a photo and its character. */
  compare: string;
}

export const giftLabels: Record<GiftLocale, GiftLabels> = {
  en: {
    example: 'Example',
    homeTitle: 'A gift that sounds like you',
    homeIntro:
      'Choose the occasion and start from an example written for it. Then make the words your own.',
    comingUp: 'Coming up',
    moreOccasions: 'More occasions',
    whoFor: 'Who is it for?',
    choosePerson: 'Choose who it is for',
    allGifts: 'See all occasions',
    languages: 'Languages',
    compare: 'Compare the photo and the character',
  },
  fr: {
    example: 'Exemple',
    homeTitle: 'Un cadeau qui vous ressemble',
    homeIntro:
      'Choisissez l’occasion et partez d’un exemple écrit pour elle. Trouvez ensuite vos propres mots.',
    comingUp: 'Bientôt',
    moreOccasions: 'Autres occasions',
    whoFor: 'C’est pour qui ?',
    choosePerson: 'Choisir la personne',
    allGifts: 'Voir toutes les occasions',
    languages: 'Langues',
    compare: 'Comparer la photo et le personnage',
  },
  de: {
    example: 'Beispiel',
    homeTitle: 'Ein Geschenk, das nach dir klingt',
    homeIntro:
      'Wähle den Anlass und beginne mit einem passenden Beispiel. Dann finde deine eigenen Worte.',
    comingUp: 'Demnächst',
    moreOccasions: 'Weitere Anlässe',
    whoFor: 'Für wen ist es?',
    choosePerson: 'Person auswählen',
    allGifts: 'Alle Anlässe ansehen',
    languages: 'Sprachen',
    compare: 'Foto und Figur vergleichen',
  },
  es: {
    example: 'Ejemplo',
    homeTitle: 'Un regalo que suena a ti',
    homeIntro:
      'Elige la ocasión y empieza con un ejemplo escrito para ella. Después, dilo con tus propias palabras.',
    comingUp: 'Próximamente',
    moreOccasions: 'Más ocasiones',
    whoFor: '¿Para quién es?',
    choosePerson: 'Elegir a la persona',
    allGifts: 'Ver todas las ocasiones',
    languages: 'Idiomas',
    compare: 'Comparar la foto y el personaje',
  },
  he: {
    example: 'דוגמה',
    homeTitle: 'מתנה במילים שלך',
    homeIntro:
      'בוחרים אירוע ומתחילים מדוגמה שנכתבה במיוחד עבורו. אחר כך מוסיפים את המילים שלכם.',
    comingUp: 'בקרוב',
    moreOccasions: 'עוד אירועים',
    whoFor: 'למי המתנה?',
    choosePerson: 'לבחור למי',
    allGifts: 'לכל האירועים',
    languages: 'שפות',
    compare: 'השוואה בין התמונה לדמות',
  },
  hi: {
    example: 'उदाहरण',
    homeTitle: 'ऐसा उपहार जिसमें आपकी बात हो',
    homeIntro:
      'अवसर चुनें और उसके लिए लिखे गए उदाहरण से शुरू करें। फिर उसे अपने शब्दों में कहें।',
    comingUp: 'आने वाले अवसर',
    moreOccasions: 'और अवसर',
    whoFor: 'यह किसके लिए है?',
    choosePerson: 'चुनें कि किसके लिए है',
    allGifts: 'सभी अवसर देखें',
    languages: 'भाषाएँ',
    compare: 'फ़ोटो और किरदार की तुलना करें',
  },
  ar: {
    example: 'مثال',
    homeTitle: 'هدية بكلماتك أنت',
    homeIntro: 'اختر المناسبة وابدأ من مثال كُتب لها، ثم عبّر بكلماتك الخاصة.',
    comingUp: 'قريبًا',
    moreOccasions: 'مناسبات أخرى',
    whoFor: 'لمن الهدية؟',
    choosePerson: 'اختر الشخص',
    allGifts: 'عرض كل المناسبات',
    languages: 'اللغات',
    compare: 'قارن بين الصورة والشخصية',
  },
  ta: {
    example: 'உதாரணம்',
    homeTitle: 'உங்கள் வார்த்தைகளில் ஒரு பரிசு',
    homeIntro:
      'நிகழ்வைத் தேர்ந்தெடுத்து, அதற்காக எழுதப்பட்ட உதாரணத்திலிருந்து தொடங்குங்கள். பிறகு உங்கள் சொந்த வார்த்தைகளில் சொல்லுங்கள்.',
    comingUp: 'விரைவில்',
    moreOccasions: 'மேலும் நிகழ்வுகள்',
    whoFor: 'இது யாருக்காக?',
    choosePerson: 'யாருக்கு என்று தேர்ந்தெடுங்கள்',
    allGifts: 'எல்லா நிகழ்வுகளையும் காண்க',
    languages: 'மொழிகள்',
    compare: 'புகைப்படத்தையும் கதாபாத்திரத்தையும் ஒப்பிடுங்கள்',
  },
};
