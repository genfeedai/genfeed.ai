import type { MarketingLocale } from '@website-src/i18n/locale-codes';

/** The same words in English, German, French and Spanish, in that order. */
export type LocalWords = readonly [string, string, string, string];

const LOCALES: Record<MarketingLocale, number> = { en: 0, de: 1, fr: 2, es: 3 };

/**
 * The questionnaire's own words. Every occasion reads them, a pet memorial
 * included, so none of them says gift, celebrate or Christmas.
 */
const PHRASES = {
  change: ['Change', 'Ändern', 'Modifier', 'Cambiar'],
  tapHelp: [
    'Tap the answer that fits best.',
    'Tippe auf die Antwort, die am besten passt.',
    'Touchez la réponse qui convient le mieux.',
    'Toca la respuesta que mejor encaje.',
  ],
  own: [
    'Write my own answer',
    'Selbst schreiben',
    'Écrire ma réponse',
    'Escribir mi respuesta',
  ],
  surprise: [
    'Choose for me',
    'Sucht ihr etwas aus',
    'Choisissez pour moi',
    'Elegid por mí',
  ],
  names: [
    'Who is in the film?',
    'Wer spielt im Film mit?',
    'Qui apparaît dans le film ?',
    '¿Quién sale en la película?',
  ],
  namesHelp: [
    'First names are enough. Two people are included.',
    'Vornamen reichen. Zwei Personen sind inklusive.',
    'Les prénoms suffisent. Deux personnes sont incluses.',
    'Basta con los nombres. Se incluyen dos personas.',
  ],
  photo: [
    'Add a photo',
    'Füge ein Foto hinzu',
    'Ajoutez une photo',
    'Añade una foto',
  ],
  photoHelp: [
    'We draw everyone from it as a film character. One photo with clear faces is enough.',
    'Danach zeichnen wir alle als Filmfiguren. Ein Foto mit gut erkennbaren Gesichtern reicht.',
    'Elle nous sert à dessiner chacun en personnage de film. Une photo aux visages bien visibles suffit.',
    'Con ella dibujamos a cada persona como personaje de película. Basta una foto con las caras bien visibles.',
  ],
  choosePhoto: [
    'Choose a photo',
    'Foto auswählen',
    'Choisir une photo',
    'Elegir una foto',
  ],
  changePhoto: [
    'Use another photo',
    'Anderes Foto nehmen',
    'Prendre une autre photo',
    'Usar otra foto',
  ],
  photoProblem: [
    'Use a JPG, PNG or WebP photo of up to 10 MB.',
    'Nimm ein Foto als JPG, PNG oder WebP mit höchstens 10 MB.',
    'Utilisez une photo JPG, PNG ou WebP de 10 Mo maximum.',
    'Usa una foto JPG, PNG o WebP de 10 MB como máximo.',
  ],
  separate: [
    'Use one photo per person',
    'Ein Foto pro Person nehmen',
    'Utiliser une photo par personne',
    'Usar una foto por persona',
  ],
  together: [
    'Use one photo of everyone',
    'Ein gemeinsames Foto nehmen',
    'Utiliser une photo de groupe',
    'Usar una foto de grupo',
  ],
  noPhoto: [
    'Continue without a photo',
    'Ohne Foto weiter',
    'Continuer sans photo',
    'Continuar sin foto',
  ],
  format: [
    'Where will you watch the film?',
    'Wo schaut ihr den Film?',
    'Où regarderez-vous le film ?',
    '¿Dónde veréis la película?',
  ],
  formatHelp: [
    'We make it in this format. You can add the other one once your film is ready.',
    'Wir machen ihn in diesem Format. Das andere kannst du dazunehmen, sobald dein Film fertig ist.',
    'Nous le créons dans ce format. Vous pourrez ajouter l’autre une fois votre film prêt.',
    'La hacemos en este formato. Podrás añadir el otro cuando tu película esté lista.',
  ],
  portrait: ['On a phone', 'Auf dem Handy', 'Sur un téléphone', 'En el móvil'],
  portraitNote: ['Upright', 'Hochformat', 'Vertical', 'Vertical'],
  landscape: [
    'On a TV or computer',
    'Am Fernseher oder Computer',
    'Sur une télé ou un ordinateur',
    'En la tele o el ordenador',
  ],
  landscapeNote: ['Wide', 'Querformat', 'Horizontal', 'Horizontal'],
  looks: [
    'What do they look like?',
    'Wie sehen die Figuren aus?',
    'À quoi ressemblent-ils ?',
    '¿Qué aspecto tienen?',
  ],
  looksHelp: [
    'Choose age, skin tone and hair for each character. We draw them from this.',
    'Wähle für jede Figur Alter, Hautton und Haare. Danach zeichnen wir sie.',
    'Choisissez l’âge, le teint et les cheveux de chaque personnage. Nous les dessinons ainsi.',
    'Elige la edad, el tono de piel y el pelo de cada personaje. Así los dibujamos.',
  ],
  skin: ['Skin tone', 'Hautton', 'Teint', 'Tono de piel'],
  hair: ['Hair', 'Haare', 'Cheveux', 'Pelo'],
  details: ['Details', 'Details', 'Détails', 'Detalles'],
  note: [
    'Anything else we should draw?',
    'Was sollen wir noch zeichnen?',
    'Autre chose à dessiner ?',
    '¿Algo más que debamos dibujar?',
  ],
  ready: [
    'Your story is ready to begin',
    'Deine Geschichte kann beginnen',
    'Votre histoire peut commencer',
    'Tu historia está lista para empezar',
  ],
  free: [
    'The poster is free and needs no payment details. You only pay if you want the film.',
    'Das Plakat ist kostenlos, ganz ohne Zahlungsdaten. Du zahlst nur, wenn du den Film möchtest.',
    'L’affiche est gratuite, sans carte bancaire. Vous ne payez que si vous voulez le film.',
    'El cartel es gratis y sin datos de pago. Solo pagas si quieres la película.',
  ],
  more: [
    'Add a voice, pets or more details',
    'Stimme, Haustiere oder mehr Details hinzufügen',
    'Ajouter une voix, des animaux ou des détails',
    'Añadir una voz, mascotas o más detalles',
  ],
} as const satisfies Record<string, LocalWords>;

export function local(words: LocalWords, locale: MarketingLocale): string {
  return words[LOCALES[locale]];
}

export function flowCopy(locale: MarketingLocale) {
  return (key: keyof typeof PHRASES): string => local(PHRASES[key], locale);
}

/**
 * Answers a buyer can tap instead of writing. The tapped words are the answer,
 * so the story reads them exactly as a typed one.
 */
export const SUGGESTIONS = {
  duration: [
    [
      'Less than a year',
      'Weniger als ein Jahr',
      'Moins d’un an',
      'Menos de un año',
    ],
    ['1 to 5 years', '1 bis 5 Jahre', '1 à 5 ans', 'De 1 a 5 años'],
    ['6 to 15 years', '6 bis 15 Jahre', '6 à 15 ans', 'De 6 a 15 años'],
    ['16 to 30 years', '16 bis 30 Jahre', '16 à 30 ans', 'De 16 a 30 años'],
    [
      'More than 30 years',
      'Mehr als 30 Jahre',
      'Plus de 30 ans',
      'Más de 30 años',
    ],
  ],
  meeting: [
    ['At work', 'Bei der Arbeit', 'Au travail', 'En el trabajo'],
    ['Through friends', 'Über Freunde', 'Par des amis', 'Por unos amigos'],
    ['Online', 'Im Internet', 'En ligne', 'Por internet'],
    [
      'At school or university',
      'In der Schule oder im Studium',
      'Pendant les études',
      'En los estudios',
    ],
    ['At a party', 'Auf einer Feier', 'À une fête', 'En una fiesta'],
    ['On a trip', 'Auf einer Reise', 'En voyage', 'En un viaje'],
  ],
  coupleMemory: [
    [
      'Our nervous first date',
      'Unser aufgeregtes erstes Date',
      'Notre premier rendez-vous un peu timide',
      'Los nervios de nuestra primera cita',
    ],
    [
      'A date where everything went wrong',
      'Ein Date, bei dem alles schiefging',
      'Un rendez-vous où tout est allé de travers',
      'Una cita en la que todo salió mal',
    ],
    [
      'A funny misunderstanding',
      'Ein lustiges Missverständnis',
      'Un drôle de malentendu',
      'Un malentendido divertido',
    ],
    [
      'A trip that did not go to plan',
      'Eine Reise, die anders lief als geplant',
      'Un voyage plein d’imprévus',
      'Un viaje que no salió según lo previsto',
    ],
    [
      'A cooking disaster',
      'Eine Panne in der Küche',
      'Une catastrophe en cuisine',
      'Un desastre en la cocina',
    ],
  ],
  gesture: [
    [
      'Making the morning coffee',
      'Morgens Kaffee kochen',
      'Préparer le café du matin',
      'Preparar el café por la mañana',
    ],
    [
      'Cooking a favourite meal',
      'Das Lieblingsessen kochen',
      'Cuisiner le plat préféré',
      'Cocinar el plato favorito',
    ],
    [
      'A message in the middle of the day',
      'Eine Nachricht mitten am Tag',
      'Un message en pleine journée',
      'Un mensaje en mitad del día',
    ],
    [
      'A long hug',
      'Eine lange Umarmung',
      'Une longue étreinte',
      'Un abrazo largo',
    ],
    [
      'Making each other laugh',
      'Einander zum Lachen bringen',
      'Se faire rire',
      'Hacernos reír',
    ],
  ],
  relationship: [
    ['They are a couple', 'Sie sind ein Paar', 'En couple', 'Son pareja'],
    [
      'Parent and child',
      'Elternteil und Kind',
      'Parent et enfant',
      'Padre o madre e hijo o hija',
    ],
    ['Siblings', 'Geschwister', 'Frères et sœurs', 'Hermanos'],
    ['Friends', 'Befreundet', 'Amis', 'Amigos'],
    ['Colleagues', 'Aus demselben Team', 'Collègues', 'Compañeros de trabajo'],
    [
      'One person is the star',
      'Eine Person steht im Mittelpunkt',
      'Une seule personne est la vedette',
      'Una sola persona es la protagonista',
    ],
  ],
  adultsMemory: [
    ['A wedding day', 'Ein Hochzeitstag', 'Un mariage', 'El día de una boda'],
    [
      'A big family gathering',
      'Ein großes Familientreffen',
      'Une grande réunion de famille',
      'Una gran reunión familiar',
    ],
    [
      'A trip together',
      'Eine gemeinsame Reise',
      'Un voyage ensemble',
      'Un viaje juntos',
    ],
    [
      'The day they first met',
      'Der Tag, an dem sie sich kennenlernten',
      'Le jour de leur rencontre',
      'El día en que se conocieron',
    ],
    [
      'An ordinary day at home',
      'Ein ganz normaler Tag zu Hause',
      'Une journée ordinaire à la maison',
      'Un día cualquiera en casa',
    ],
  ],
  wish: [
    [
      'For always being there',
      'Dafür, dass sie immer da sind',
      'D’avoir toujours été là',
      'Por estar siempre ahí',
    ],
    [
      'For all the laughter',
      'Für all das Lachen',
      'De tous les fous rires',
      'Por todas las risas',
    ],
    [
      'For their patience',
      'Für ihre Geduld',
      'De leur patience',
      'Por su paciencia',
    ],
    [
      'For everything we learned from them',
      'Für alles, was wir von ihnen gelernt haben',
      'De tout ce que nous avons appris d’eux',
      'Por todo lo que nos han enseñado',
    ],
    ['For their love', 'Für ihre Liebe', 'De leur amour', 'Por su cariño'],
  ],
  interests: [
    ['Animals', 'Tiere', 'Les animaux', 'Los animales'],
    ['Dinosaurs', 'Dinosaurier', 'Les dinosaures', 'Los dinosaurios'],
    ['Space', 'Das Weltall', 'L’espace', 'El espacio'],
    ['Sport', 'Sport', 'Le sport', 'El deporte'],
    [
      'Music and dancing',
      'Musik und Tanzen',
      'La musique et la danse',
      'La música y el baile',
    ],
    [
      'Cars and trains',
      'Autos und Züge',
      'Les voitures et les trains',
      'Los coches y los trenes',
    ],
    [
      'Drawing and crafts',
      'Malen und Basteln',
      'Le dessin et le bricolage',
      'El dibujo y las manualidades',
    ],
  ],
  strength: [
    [
      'Being kind',
      'Lieb zu anderen sein',
      'La gentillesse',
      'Ser amable con los demás',
    ],
    [
      'Making people laugh',
      'Andere zum Lachen bringen',
      'Faire rire les autres',
      'Hacer reír a la gente',
    ],
    [
      'Inventing stories',
      'Geschichten erfinden',
      'Inventer des histoires',
      'Inventar historias',
    ],
    ['Being brave', 'Mutig sein', 'Le courage', 'Ser valiente'],
    ['Never giving up', 'Nie aufgeben', 'La persévérance', 'No rendirse nunca'],
    [
      'Helping others',
      'Anderen helfen',
      'Aider les autres',
      'Ayudar a los demás',
    ],
  ],
} as const satisfies Record<string, readonly LocalWords[]>;

/** What a character is drawn from without a photo: the tile, then the words. */
export const LOOKS = {
  age: {
    child: {
      drawn: 'young child',
      label: ['Child', 'Kind', 'Enfant', 'Niño o niña'],
    },
    teen: {
      drawn: 'teenager',
      label: ['Teen', 'Teenager', 'Ado', 'Adolescente'],
    },
    twenties: {
      drawn: 'adult in their twenties or thirties',
      label: ['20–39', '20–39', '20–39', '20–39'],
    },
    forties: {
      drawn: 'adult in their forties or fifties',
      label: ['40–59', '40–59', '40–59', '40–59'],
    },
    sixties: {
      drawn: 'adult in their sixties',
      label: ['60–69', '60–69', '60–69', '60–69'],
    },
    seventies: {
      drawn: 'adult over seventy',
      label: ['70+', '70+', '70+', '70+'],
    },
  },
  skin: {
    fair: { drawn: 'fair skin', label: ['Fair', 'Hell', 'Clair', 'Claro'] },
    medium: {
      drawn: 'medium skin tone',
      label: ['Medium', 'Mittel', 'Moyen', 'Medio'],
    },
    brown: { drawn: 'brown skin', label: ['Brown', 'Braun', 'Mat', 'Moreno'] },
    dark: {
      drawn: 'dark skin',
      label: ['Dark', 'Dunkel', 'Foncé', 'Oscuro'],
    },
  },
  hair: {
    black: {
      drawn: 'black hair',
      label: ['Black', 'Schwarz', 'Noirs', 'Negro'],
    },
    brown: {
      drawn: 'brown hair',
      label: ['Brown', 'Braun', 'Bruns', 'Castaño'],
    },
    blonde: {
      drawn: 'blonde hair',
      label: ['Blonde', 'Blond', 'Blonds', 'Rubio'],
    },
    red: { drawn: 'red hair', label: ['Red', 'Rot', 'Roux', 'Pelirrojo'] },
    grey: {
      drawn: 'grey or white hair',
      label: ['Grey or white', 'Grau oder weiß', 'Gris ou blancs', 'Canoso'],
    },
    none: { drawn: 'no hair', label: ['None', 'Keine', 'Aucun', 'Sin pelo'] },
  },
  details: {
    glasses: {
      drawn: 'glasses',
      label: ['Glasses', 'Brille', 'Lunettes', 'Gafas'],
    },
    beard: { drawn: 'a beard', label: ['Beard', 'Bart', 'Barbe', 'Barba'] },
    long: {
      drawn: 'long hair',
      label: ['Long hair', 'Lange Haare', 'Cheveux longs', 'Pelo largo'],
    },
    curly: {
      drawn: 'curly hair',
      label: ['Curly hair', 'Locken', 'Cheveux bouclés', 'Pelo rizado'],
    },
  },
} as const satisfies Record<
  string,
  Record<string, { drawn: string; label: LocalWords }>
>;
