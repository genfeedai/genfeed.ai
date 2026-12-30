// next.config loads this file, where workspace packages resolve as types only.
import type {
  ChristmasRecipient,
  EventSlug,
  FilmRecipient,
} from '@genfeedai/contracts/constants';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';

const phrases = {
  title: [
    'Your own Christmas film, starring you',
    'Euer eigener Weihnachtsfilm mit euch in den Hauptrollen',
    'Votre film de Noël, avec vous dans le premier rôle',
    'Tu película de Navidad, contigo en el papel protagonista',
  ],
  /** The end of title, set apart in the hero. */
  titleAccent: [
    'starring you',
    'mit euch in den Hauptrollen',
    'avec vous dans le premier rôle',
    'contigo en el papel protagonista',
  ],
  /** Shown with the offer once the event's order date has passed. */
  notGuaranteed: [
    'We still make your film, but we can’t guarantee it arrives in time for the day itself.',
    'Wir machen euren Film trotzdem, können aber nicht garantieren, dass er rechtzeitig zum Fest ankommt.',
    'Nous réalisons toujours votre film, mais nous ne pouvons pas garantir qu’il arrive à temps pour le jour J.',
    'Seguimos haciendo tu película, pero no podemos garantizar que llegue a tiempo para el día señalado.',
  ],
  intro: [
    'Give someone the moment they recognise your story. The first train you missed together. The name of a favourite bear. We turn those little details into a narrated, animated film where the people you love are the stars.',
    'Schenke den Moment, in dem jemand eure Geschichte wiedererkennt. Der erste verpasste Zug zu zweit. Der Name des Lieblingsteddys. Aus euren kleinen Momenten wird ein erzählter Animationsfilm, in dem ihr die Hauptrollen spielt.',
    'Offrez cet instant où l’on reconnaît son histoire. Le premier train raté à deux. Le nom du doudou préféré. Ces petits détails deviennent un film d’animation raconté, dont vos proches sont les héros.',
    'Regala ese instante en que alguien reconoce su historia. El primer tren que perdisteis juntos. El nombre del osito favorito. Convertimos esos pequeños detalles en una película de animación narrada, protagonizada por quienes más quieres.',
  ],
  start: [
    'Create my free poster',
    'Mein kostenloses Plakat gestalten',
    'Créer mon affiche gratuite',
    'Crear mi cartel gratis',
  ],
  preview: [
    'Free poster preview, no payment details',
    'Kostenlose Plakatvorschau ohne Zahlungsdaten',
    'Aperçu gratuit de l’affiche, sans carte bancaire',
    'Vista previa del cartel gratis, sin datos de pago',
  ],
  deadline: [
    'Order by 24 December, 10:00 CET, for Christmas Eve',
    'Bis 24. Dezember, 10:00 Uhr MEZ, bestellen und an Heiligabend verschenken',
    'Commandez avant le 24 décembre à 10 h (CET) pour le réveillon',
    'Haz tu pedido antes del 24 de diciembre a las 10:00 (CET) para Nochebuena',
  ],
  countdownOrder: [
    'Order in time for Christmas Eve',
    'Rechtzeitig für Heiligabend bestellen',
    'Commandez à temps pour le réveillon',
    'Pide a tiempo para Nochebuena',
  ],
  countdownLate: [
    'Christmas is in',
    'Weihnachten ist in',
    'Noël est dans',
    'Navidad llega en',
  ],
  countdownNext: [
    'Christmas {year} is in',
    'Weihnachten {year} ist in',
    'Noël {year} est dans',
    'Navidad {year} llega en',
  ],
  countdownLastCall: [
    'Last chance',
    'Letzte Chance',
    'Dernière chance',
    'Última oportunidad',
  ],
  countdownDaysLeft: [
    'Only {n} days left',
    'Nur noch {n} Tage',
    'Plus que {n} jours',
    'Solo quedan {n} días',
  ],
  countdownDays: ['Days', 'Tage', 'Jours', 'Días'],
  countdownHours: ['Hours', 'Std.', 'Heures', 'Horas'],
  countdownMinutes: ['Min', 'Min.', 'Min', 'Min'],
  countdownSeconds: ['Sec', 'Sek.', 'Sec', 'Seg'],
  late: [
    'A printable poster to give while we finish your film',
    'Ein Plakat zum Ausdrucken, während dein Film entsteht',
    'Une affiche à offrir en attendant le film',
    'Un cartel para imprimir mientras terminamos tu película',
  ],
  guarantee: [
    'Don’t love it? Write to support@genfeed.ai within 14 days of delivery and we remake your film once, free. Still not happy? Full refund.',
    'Nicht begeistert? Schreib innerhalb von 14 Tagen nach Lieferung an support@genfeed.ai, dann erstellen wir deinen Film einmal kostenlos neu. Immer noch nicht zufrieden? Volle Erstattung.',
    'Pas convaincu ? Écrivez à support@genfeed.ai dans les 14 jours suivant la livraison et nous refaisons votre film une fois, gratuitement. Toujours pas convaincu ? Remboursement intégral.',
    '¿No te encanta? Escribe a support@genfeed.ai en los 14 días posteriores a la entrega y rehacemos tu película una vez, gratis. ¿Sigues sin estar contento? Reembolso completo.',
  ],
  how: ['How it works', 'So geht’s', 'Comment ça marche', 'Cómo funciona'],
  who: [
    'Who will you surprise?',
    'Wen möchtest du überraschen?',
    'À qui l’offrir ?',
    '¿A quién vas a sorprender?',
  ],
  versions: [
    'Choose your film',
    'Wähle deinen Film',
    'Choisissez votre film',
    'Elige tu película',
  ],
  scenes: ['scenes', 'Szenen', 'scènes', 'escenas'],
  extras: [
    'Make it yours',
    'Ganz persönlich',
    'Une touche personnelle',
    'Tu toque personal',
  ],
  extraPerson: [
    'Each additional person or pet',
    'Jede weitere Person oder jedes Haustier',
    'Par personne ou animal supplémentaire',
    'Cada persona o mascota adicional',
  ],
  pet: ['Pet', 'Haustier', 'Animal', 'Mascota'],
  addPet: [
    'Add a pet',
    'Haustier hinzufügen',
    'Ajouter un animal',
    'Añadir una mascota',
  ],
  petName: ['Name', 'Name', 'Nom', 'Nombre'],
  species: ['Kind of animal', 'Tierart', 'Type d’animal', 'Tipo de animal'],
  dog: ['Dog', 'Hund', 'Chien', 'Perro'],
  cat: ['Cat', 'Katze', 'Chat', 'Gato'],
  other: ['Other', 'Anderes Tier', 'Autre', 'Otro'],
  otherSpecies: [
    'Which animal?',
    'Welches Tier?',
    'Quel animal ?',
    '¿Qué animal?',
  ],
  appearance: [
    'Breed, colour and markings',
    'Rasse, Farbe und Merkmale',
    'Race, couleur et signes distinctifs',
    'Raza, color y rasgos distintivos',
  ],
  narrator: ['Narrator', 'Erzählstimme', 'Voix du récit', 'Voz narradora'],
  playSample: [
    'Play or pause sample',
    'Hörprobe abspielen oder anhalten',
    'Écouter ou arrêter l’extrait',
    'Reproducir o pausar la muestra',
  ],
  letter: [
    'Your letter read aloud',
    'Dein vorgelesener Brief',
    'Votre lettre lue à voix haute',
    'Tu carta leída en voz alta',
  ],
  radio: [
    'Children’s audio adventure · MP3',
    'Kinderhörspiel · MP3',
    'Conte audio pour enfants · MP3',
    'Cuento infantil en audio · MP3',
  ],
  book: [
    'Illustrated storybook · PDF',
    'Bilderbuch · PDF',
    'Livre illustré · PDF',
    'Libro ilustrado · PDF',
  ],
  format: [
    'Your film in the other format',
    'Dein Film im anderen Format',
    'Votre film dans l’autre format',
    'Tu película en el otro formato',
  ],
  addLandscape: [
    'Want to watch it on the TV too?',
    'Auch auf dem Fernseher ansehen?',
    'Envie de le voir aussi à la télé ?',
    '¿Quieres verla también en la tele?',
  ],
  addPortrait: [
    'Want it for your phone too?',
    'Auch fürs Handy?',
    'Envie de l’avoir aussi sur votre téléphone ?',
    '¿La quieres también para el móvil?',
  ],
  addFormatBody: [
    'We film your story again in the other format, so nothing is cut off. Same story, voice, music and characters, with newly filmed scenes.',
    'Wir filmen deine Geschichte im anderen Format noch einmal, damit nichts abgeschnitten wird. Gleiche Geschichte, Stimme, Musik und Figuren, mit neu gefilmten Szenen.',
    'Nous filmons à nouveau votre histoire dans l’autre format, pour que rien ne soit coupé. Même histoire, même voix, même musique et mêmes personnages, avec des scènes refilmées.',
    'Volvemos a filmar tu historia en el otro formato para que no se corte nada. La misma historia, voz, música y personajes, con escenas filmadas de nuevo.',
  ],
  buyFormat: [
    'Add this format',
    'Format dazunehmen',
    'Ajouter ce format',
    'Añadir este formato',
  ],
  makingFormat: [
    'We’re filming your story in the other format. It appears here once it’s ready, usually within a few hours.',
    'Wir filmen deine Geschichte im anderen Format. Der Film erscheint hier, sobald er fertig ist, meist in wenigen Stunden.',
    'Nous filmons votre histoire dans l’autre format. Le film apparaîtra ici une fois prêt, en général en quelques heures.',
    'Estamos filmando tu historia en el otro formato. Aparecerá aquí cuando esté lista, normalmente en unas horas.',
  ],
  song: [
    'Personal end-credits song',
    'Persönliches Lied im Abspann',
    'Chanson personnalisée du générique',
    'Canción personalizada para los créditos',
  ],
  faq: [
    'Questions about your gift',
    'Fragen zu deinem Geschenk',
    'Questions sur votre cadeau',
    'Preguntas sobre tu regalo',
  ],
  photoQ: [
    'Do I need a photo?',
    'Brauche ich ein Foto?',
    'Faut-il une photo ?',
    '¿Necesito una foto?',
  ],
  photoA: [
    'A description works too. Two people are included, and each additional person or pet costs extra. Everyone becomes a warm, animated film character.',
    'Eine Beschreibung reicht auch. Zwei Personen sind inklusive, jede weitere Person und jedes Haustier kostet extra. Alle werden zu liebevollen Animationsfiguren.',
    'Une description suffit aussi. Deux personnes sont incluses, chaque personne ou animal en plus est payant. Chacun devient un personnage de film d’animation.',
    'También basta una descripción. Se incluyen dos personas y cada persona o mascota adicional se paga aparte. Todos se convierten en personajes de película de animación.',
  ],
  petQ: [
    'Can our dog or cat be in the film?',
    'Kann unser Hund oder unsere Katze im Film mitspielen?',
    'Notre chien ou notre chat peut-il être dans le film ?',
    '¿Puede salir nuestro perro o gato en la película?',
  ],
  petA: [
    'Yes. Add up to two pets with their name, the kind of animal and how to recognise them. They appear as animals in the story and the pictures. Each pet costs the same as an additional person.',
    'Ja. Gib bis zu zwei Haustiere mit Namen, Tierart und Erkennungsmerkmalen an. Sie kommen als Tiere in der Geschichte und in den Bildern vor. Jedes Haustier kostet so viel wie eine weitere Person.',
    'Oui. Ajoutez jusqu’à deux animaux avec leur nom, leur espèce et leurs signes distinctifs. Ils apparaissent comme des animaux dans l’histoire et les images. Chaque animal coûte autant qu’une personne supplémentaire.',
    'Sí. Añade hasta dos mascotas con su nombre, qué animal son y cómo reconocerlas. Aparecen como animales en la historia y en las imágenes. Cada mascota cuesta lo mismo que una persona adicional.',
  ],
  timeQ: [
    'When can we watch it?',
    'Wann können wir ihn ansehen?',
    'Quand voir le film ?',
    '¿Cuándo podemos verla?',
  ],
  timeA: [
    'Look for your story within an hour. You have 12 hours to edit it before automatic approval; late orders get a shorter edit window. Within a few hours of approval we’ll email your film as an MP4.',
    'Deine Geschichte ist in etwa einer Stunde fertig. Du hast 12 Stunden Zeit, sie anzupassen, danach wird sie automatisch freigegeben; bei späten Bestellungen ist die Frist kürzer. Wenige Stunden nach Freigabe schicken wir dir den Link zu deinem Film als MP4 per E-Mail.',
    'Votre histoire arrive en une heure environ. Vous avez 12 heures pour la modifier avant validation automatique ; les commandes tardives ont un délai plus court. Quelques heures après validation, vous recevrez le lien de votre film en MP4.',
    'Recibirás tu historia en aproximadamente una hora. Tienes 12 horas para editarla antes de la aprobación automática; los pedidos de última hora tienen un plazo más corto. Pocas horas después te enviaremos el enlace a tu película en MP4.',
  ],
  freeQ: [
    'Is the poster really free?',
    'Ist das Plakat wirklich kostenlos?',
    'L’affiche est-elle vraiment gratuite ?',
    '¿El cartel es realmente gratis?',
  ],
  freeA: [
    'Yes. Answer the questions, leave your email and we send a watermarked poster of your story. No payment details, no obligation.',
    'Ja. Beantworte die Fragen, hinterlasse deine E-Mail, und wir schicken dir ein Plakat eurer Geschichte mit Wasserzeichen. Ohne Zahlungsdaten, ohne Verpflichtung.',
    'Oui. Répondez aux questions, laissez votre e-mail et nous vous envoyons une affiche filigranée de votre histoire. Sans carte bancaire, sans engagement.',
    'Sí. Responde las preguntas, deja tu correo y te enviamos un cartel de tu historia con marca de agua. Sin datos de pago ni compromiso.',
  ],
  editQ: [
    'Can I change the story?',
    'Kann ich die Geschichte ändern?',
    'Puis-je modifier l’histoire ?',
    '¿Puedo cambiar la historia?',
  ],
  editA: [
    'Yes. After checkout you review the scenes and edit the words. We only record once you approve, or after 12 hours; late orders get a shorter edit window.',
    'Ja. Nach dem Kauf prüfst du die Szenen und änderst den Text. Wir vertonen erst nach deiner Freigabe oder nach 12 Stunden; bei späten Bestellungen ist die Frist kürzer.',
    'Oui. Après l’achat, vous vérifiez les scènes et modifiez le texte. Nous enregistrons seulement après votre validation, ou au bout de 12 heures ; les commandes tardives ont un délai plus court.',
    'Sí. Tras la compra revisas las escenas y editas el texto. Solo grabamos cuando lo apruebas o pasadas 12 horas; los pedidos de última hora tienen un plazo más corto.',
  ],
  deliverQ: [
    'What do I receive?',
    'Was bekomme ich?',
    'Que vais-je recevoir ?',
    '¿Qué recibo?',
  ],
  deliverA: [
    'A private link to your film as an MP4, by email. You choose upright for the phone or wide for the TV, and can add the other format once it’s ready. Any extras you add arrive by email too.',
    'Einen privaten Link zu deinem Film als MP4, per E-Mail. Du wählst Hochformat fürs Handy oder Querformat für den Fernseher und kannst das andere Format dazunehmen, sobald er fertig ist. Gebuchte Extras bekommst du ebenfalls per E-Mail.',
    'Un lien privé vers votre film en MP4, par e-mail. Vous choisissez le format vertical pour le téléphone ou horizontal pour la télé, et pouvez ajouter l’autre une fois le film prêt. Les options choisies vous sont aussi envoyées par e-mail.',
    'Un enlace privado a tu película en MP4, por correo. Eliges formato vertical para el móvil u horizontal para la tele, y puedes añadir el otro cuando esté lista. Los extras que añadas también te llegan por correo.',
  ],
  refundQ: [
    'What if we don’t love it?',
    'Und wenn er uns nicht gefällt?',
    'Et si le film ne nous plaît pas ?',
    '¿Y si no nos encanta?',
  ],
  from: ['From', 'Ab', 'À partir de', 'Desde'],
  lede: [
    'Send a photo and a few memories. We turn them into a narrated, animated film to give this Christmas.',
    'Schick ein Foto und ein paar Erinnerungen. Wir machen daraus einen erzählten Animationsfilm zum Verschenken an Weihnachten.',
    'Envoyez une photo et quelques souvenirs. Nous en faisons un film d’animation raconté, à offrir pour Noël.',
    'Envía una foto y algunos recuerdos. Los convertimos en una película de animación narrada para regalar esta Navidad.',
  ],
  watchExample: [
    'Watch an example',
    'Beispiel ansehen',
    'Voir un exemple',
    'Ver un ejemplo',
  ],
  fromExample: [
    'From an example film',
    'Aus einem Beispielfilm',
    'Extrait d’un film d’exemple',
    'De una película de ejemplo',
  ],
  photosCta: [
    'See Christmas photos',
    'Weihnachtsfotos ansehen',
    'Voir les photos de Noël',
    'Ver las fotos de Navidad',
  ],
  dragCompare: [
    'Drag to compare',
    'Zum Vergleichen ziehen',
    'Faites glisser pour comparer',
    'Desliza para comparar',
  ],
  step1Title: [
    'Tell us your story',
    'Erzähle eure Geschichte',
    'Racontez votre histoire',
    'Cuéntanos vuestra historia',
  ],
  step1Body: [
    'Answer a few questions about the people and moments you love. A photo helps, a description works too.',
    'Beantworte ein paar Fragen zu euren Menschen und Momenten. Ein Foto hilft, eine Beschreibung reicht auch.',
    'Répondez à quelques questions sur vos proches et vos moments. Une photo aide, une description suffit aussi.',
    'Responde unas preguntas sobre tus personas y momentos favoritos. Una foto ayuda, pero basta una descripción.',
  ],
  step2Title: [
    'See your free poster',
    'Sieh dein Gratis-Plakat',
    'Recevez votre affiche gratuite',
    'Recibe tu cartel gratis',
  ],
  step2Body: [
    'We draw your story as an animated poster and email it to you. No payment details needed.',
    'Wir zeichnen ein Plakat eurer Geschichte und schicken es dir per E-Mail. Ohne Zahlungsdaten.',
    'Nous dessinons une affiche de votre histoire et vous l’envoyons par e-mail. Sans carte bancaire.',
    'Dibujamos un cartel de tu historia y te lo enviamos por correo. Sin datos de pago.',
  ],
  step3Title: [
    'Make the story yours',
    'Feinschliff für eure Geschichte',
    'Personnalisez l’histoire',
    'Haz tuya la historia',
  ],
  step3Body: [
    'Pick your length, then review every scene and edit the words before we record the narration.',
    'Wähle die Länge, prüfe jede Szene und passe den Text an, bevor wir die Erzählung aufnehmen.',
    'Choisissez la durée, relisez chaque scène et ajustez le texte avant l’enregistrement de la narration.',
    'Elige la duración, revisa cada escena y ajusta el texto antes de grabar la narración.',
  ],
  step4Title: [
    'Watch it together',
    'Gemeinsam ansehen',
    'Regardez-le ensemble',
    'Disfrutadla juntos',
  ],
  step4Body: [
    'Your film arrives as an MP4 within a few hours of approval, ready for the phone or the TV on Christmas Eve.',
    'Dein Film kommt wenige Stunden nach Freigabe als MP4, bereit für Handy oder Fernseher an Heiligabend.',
    'Votre film arrive en MP4 quelques heures après validation, prêt pour le mobile ou la télévision le soir du réveillon.',
    'Tu película llega en MP4 pocas horas después de la aprobación, lista para el móvil o la tele en Nochebuena.',
  ],
  example: ['Example', 'Beispiel', 'Exemple', 'Ejemplo'],
  scenesTitle: [
    'Every scene drawn around your story',
    'Jede Szene nach eurer Geschichte gezeichnet',
    'Chaque scène dessinée d’après votre histoire',
    'Cada escena dibujada a partir de vuestra historia',
  ],
  scenesLede: [
    'Scenes from example films. Yours is made from the people and memories you tell us about.',
    'Szenen aus Beispielfilmen. Deiner entsteht aus den Menschen und Erinnerungen, von denen du uns erzählst.',
    'Des scènes de films d’exemple. Le vôtre naît des personnes et des souvenirs que vous nous confiez.',
    'Escenas de películas de ejemplo. La tuya nace de las personas y recuerdos que nos cuentes.',
  ],
  motionTitle: [
    'The key moments come to life',
    'Die schönsten Momente werden lebendig',
    'Les moments clés prennent vie',
    'Los momentos clave cobran vida',
  ],
  motionLede: [
    'Two moments from example films, animated the way yours will be.',
    'Zwei Momente aus Beispielfilmen, so animiert wie in deinem Film.',
    'Deux moments de films d’exemple, animés comme le sera le vôtre.',
    'Dos momentos de películas de ejemplo, animados como la tuya.',
  ],
  photoTitle: [
    'From your photo to the star of the film',
    'Vom Foto zur Hauptrolle',
    'De votre photo au héros du film',
    'De tu foto al protagonista de la película',
  ],
  photoLede: [
    'Add a photo and we redraw each person as an animated character who keeps their hair, glasses and smile. No photo? A short description works too.',
    'Lade ein Foto hoch und wir zeichnen jede Person als Animationsfigur, mit ihren Haaren, ihrer Brille und ihrem Lächeln. Kein Foto? Eine kurze Beschreibung reicht auch.',
    'Ajoutez une photo et nous redessinons chaque personne en personnage animé qui garde sa coiffure, ses lunettes et son sourire. Pas de photo ? Une courte description suffit.',
    'Añade una foto y redibujamos a cada persona como un personaje animado que conserva su pelo, sus gafas y su sonrisa. ¿Sin foto? Basta una breve descripción.',
  ],
  yourPhoto: ['Your photo', 'Dein Foto', 'Votre photo', 'Tu foto'],
  inFilm: [
    'In your film',
    'In deinem Film',
    'Dans votre film',
    'En tu película',
  ],
  photoNote: [
    'Example photos and the characters drawn from them.',
    'Beispielfotos und die daraus gezeichneten Figuren.',
    'Des photos d’exemple et les personnages dessinés à partir d’elles.',
    'Fotos de ejemplo y los personajes dibujados a partir de ellas.',
  ],
  versionsLede: [
    'Every film is narrated, animated and yours to review. Pick the length after you have seen your poster. One payment, no subscription.',
    'Jeder Film ist erzählt, animiert und von dir geprüft. Die Länge wählst du, nachdem du dein Plakat gesehen hast. Einmal zahlen, kein Abo.',
    'Chaque film est raconté, animé et relu par vous. Choisissez la durée après avoir vu votre affiche. Un seul paiement, sans abonnement.',
    'Cada película está narrada, animada y revisada por ti. Elige la duración después de ver tu cartel. Un solo pago, sin suscripción.',
  ],
  incNarration: [
    'Narrated in your words',
    'Mit deinen Worten erzählt',
    'Racontée avec vos mots',
    'Narrada con tus palabras',
  ],
  incAnimated: [
    'Key moments animated',
    'Besondere Momente animiert',
    'Moments clés animés',
    'Momentos clave animados',
  ],
  incReview: [
    'Story review before we record',
    'Geschichte vor der Vertonung prüfen',
    'Relecture avant l’enregistrement',
    'Revisión antes de grabar',
  ],
  incMp4: [
    'MP4 for phone or TV',
    'MP4 für Handy oder TV',
    'MP4 pour mobile ou télévision',
    'MP4 para móvil o televisión',
  ],
  extrasLede: [
    'Optional, added when you order.',
    'Optional, bei der Bestellung hinzufügen.',
    'En option, à ajouter lors de la commande.',
    'Opcional, se añade al hacer el pedido.',
  ],
  guaranteeTitle: [
    'Love it, or your money back',
    'Begeistert oder Geld zurück',
    'Conquis ou remboursé',
    'Te encanta o te devolvemos el dinero',
  ],
  next: ['Continue', 'Weiter', 'Continuer', 'Continuar'],
  back: ['Back', 'Zurück', 'Retour', 'Atrás'],
  optional: ['Optional', 'Optional', 'Facultatif', 'Opcional'],
  name: ['First name', 'Vorname', 'Prénom', 'Nombre'],
  age: ['Age', 'Alter', 'Âge', 'Edad'],
  role: [
    'Role in the story',
    'Rolle in der Geschichte',
    'Rôle dans l’histoire',
    'Papel en la historia',
  ],
  add: [
    'Add a person',
    'Person hinzufügen',
    'Ajouter une personne',
    'Añadir una persona',
  ],
  remove: ['Remove', 'Entfernen', 'Retirer', 'Quitar'],
  email: [
    'Where should we send your poster?',
    'Wohin dürfen wir dein Plakat schicken?',
    'Où envoyer votre affiche ?',
    '¿Adónde enviamos tu cartel?',
  ],
  notice: [
    'We’ll email your private preview link, up to three reminders and one deadline email. Unsubscribe at any time. Unpurchased previews are deleted after 12 months.',
    'Du erhältst deinen privaten Vorschaulink, bis zu drei Erinnerungen und eine E-Mail zum Bestellschluss. Jederzeit abbestellbar. Ungekaufte Vorschauen werden nach 12 Monaten gelöscht.',
    'Vous recevrez votre lien privé, jusqu’à trois rappels et un dernier message avant la date limite. Désabonnement à tout moment. Les aperçus sans achat sont effacés après 12 mois.',
    'Te enviaremos el enlace privado, hasta tres recordatorios y un aviso de la fecha límite. Puedes darte de baja cuando quieras. Las vistas previas sin compra se eliminan a los 12 meses.',
  ],
  busy: ['One moment…', 'Einen Moment…', 'Un instant…', 'Un momento…'],
  error: [
    'Please check your details and try again.',
    'Bitte Angaben prüfen und erneut versuchen.',
    'Vérifiez vos informations et réessayez.',
    'Revisa tus datos e inténtalo de nuevo.',
  ],
  limit: [
    'Preview limit reached. Try again tomorrow.',
    'Vorschaulimit erreicht. Versuche es morgen erneut.',
    'Limite atteinte. Réessayez demain.',
    'Has alcanzado el límite. Inténtalo mañana.',
  ],
  poster: [
    'We’re drawing your poster. You can close this page and wait for your email.',
    'Dein Plakat wird gezeichnet. Du kannst diese Seite schließen und auf die E-Mail warten.',
    'Votre affiche prend forme. Vous pouvez fermer cette page et attendre notre e-mail.',
    'Estamos dibujando tu cartel. Puedes cerrar esta página y esperar el correo.',
  ],
  sample: [
    'A page from your picture book',
    'Eine Seite aus deinem Bilderbuch',
    'Une page de votre livre',
    'Una página de tu libro',
  ],
  buy: [
    'Order my film',
    'Meinen Film bestellen',
    'Commander mon film',
    'Pedir mi película',
  ],
  more: [
    'Add to my order',
    'Zur Bestellung hinzufügen',
    'Ajouter à ma commande',
    'Añadir al pedido',
  ],
  writing: [
    'We’re drawing your story. We’ll email you when it’s time to review it.',
    'Wir zeichnen deine Geschichte und melden uns per E-Mail zur Freigabe.',
    'Nous dessinons votre histoire. Un e-mail vous invitera à la relire.',
    'Estamos dibujando tu historia. Te avisaremos por correo para que la revises.',
  ],
  review: [
    'Make the story yours',
    'Passe deine Geschichte an',
    'Personnalisez votre histoire',
    'Personaliza tu historia',
  ],
  until: [
    'Automatic approval',
    'Automatische Freigabe',
    'Validation automatique',
    'Aprobación automática',
  ],
  redo: [
    'Redraw this scene',
    'Szene neu zeichnen',
    'Redessiner la scène',
    'Volver a dibujar',
  ],
  approve: [
    'Approve and make my film',
    'Freigeben und Film erstellen',
    'Valider et créer mon film',
    'Aprobar y crear mi película',
  ],
  render: [
    'Your film is in production. Look for an email within a few hours.',
    'Dein Film entsteht. Du erhältst in wenigen Stunden eine E-Mail.',
    'Votre film est en cours de création. Vous recevrez un e-mail d’ici quelques heures.',
    'Estamos creando tu película. Recibirás un correo en unas horas.',
  ],
  failed: [
    'We couldn’t complete the story. Contact support with your order email.',
    'Die Geschichte konnte nicht erstellt werden. Schreib dem Support mit der E-Mail-Adresse deiner Bestellung.',
    'Création impossible. Contactez l’assistance avec l’adresse de votre commande.',
    'No pudimos terminar la historia. Contacta con soporte con el correo de tu pedido.',
  ],
  refused: [
    'We couldn’t use this photo. Try a different picture or a description.',
    'Dieses Foto wurde abgelehnt. Versuche ein anderes Bild oder eine Beschreibung.',
    'Cette photo a été refusée. Essayez une autre image ou une description.',
    'No pudimos usar esta foto. Prueba otra imagen o una descripción.',
  ],
  download: ['Download', 'Herunterladen', 'Télécharger', 'Descargar'],
  print: [
    'Printable poster',
    'Druckbares Plakat',
    'Affiche à imprimer',
    'Cartel para imprimir',
  ],
  unsubscribe: [
    'Stop reminders',
    'Erinnerungen abbestellen',
    'Me désabonner des rappels',
    'Cancelar recordatorios',
  ],
  stopped: [
    'Reminders off',
    'Erinnerungen abbestellt',
    'Rappels désactivés',
    'Recordatorios cancelados',
  ],
  upsell: [
    'Make a Christmas film with this photo',
    'Mit diesem Foto einen Weihnachtsfilm gestalten',
    'Créer un film de Noël avec cette photo',
    'Crear una película de Navidad con esta foto',
  ],
} as const;

const gifts = {
  partner: [
    'Your love story on Christmas Eve',
    'Eure Liebesgeschichte an Heiligabend',
    'Votre histoire d’amour à Noël',
    'Vuestra historia de amor en Navidad',
  ],
  kids: [
    'A Christmas adventure for your little hero',
    'Ein Weihnachtsabenteuer für kleine Helden',
    'Une aventure de Noël pour votre enfant',
    'Una aventura de Navidad para tu peque',
  ],
  mum: [
    'For Mum, who made Christmas magical',
    'Für Mama, die Weihnachten verzaubert hat',
    'Pour maman, la magie de Noël',
    'Para mamá, que hizo mágica la Navidad',
  ],
  parents: [
    'A Christmas thank-you for your parents',
    'Ein Weihnachtsdank für deine Eltern',
    'Un merci de Noël pour vos parents',
    'Un gracias navideño para tus padres',
  ],
  grandparents: [
    'Grandparents, the keepers of our stories',
    'Großeltern, die unsere Geschichten bewahren',
    'Les grands-parents, gardiens de nos histoires',
    'Abuelos, guardianes de nuestras historias',
  ],
  everything: [
    'For the one who has everything',
    'Für Menschen, die schon alles haben',
    'Pour qui a déjà tout',
    'Para quien ya lo tiene todo',
  ],
} as const;
const examples = {
  partner: [
    'The café where you met opens for one more dance under the snow.',
    'Das Café eures ersten Treffens öffnet für einen Tanz im Schnee.',
    'Le café de votre rencontre rouvre pour une danse sous la neige.',
    'El café donde os conocisteis abre para un baile bajo la nieve.',
  ],
  kids: [
    'Their favourite toy comes to life to lead a midnight rescue.',
    'Das Lieblingsspielzeug erwacht und führt eine Rettung um Mitternacht an.',
    'Son jouet préféré prend vie pour une mission de sauvetage à minuit.',
    'Su juguete favorito cobra vida para una misión de rescate a medianoche.',
  ],
  mum: [
    'The scent of her cinnamon biscuits opens the door to a childhood Christmas.',
    'Der Duft ihrer Zimtsterne öffnet die Tür zu Weihnachten wie früher.',
    'Le parfum de ses biscuits à la cannelle ouvre la porte sur un Noël d’enfance.',
    'El aroma de sus galletas de canela abre la puerta a la Navidad de tu infancia.',
  ],
  parents: [
    'A faded family photo brings back the year you all chose the crooked tree.',
    'Ein altes Foto erinnert an das Jahr, als ihr die schiefe Tanne gewählt habt.',
    'Une vieille photo fait revivre l’année où vous avez choisi le sapin de travers.',
    'Una vieja foto revive el año en que elegisteis el abeto torcido.',
  ],
  grandparents: [
    'A little train carries three generations to the street where it all began.',
    'Ein kleiner Zug bringt drei Generationen zurück in die Straße, in der alles begann.',
    'Un petit train ramène trois générations dans la rue où tout a commencé.',
    'Un tren lleva a tres generaciones a la calle donde empezó todo.',
  ],
  everything: [
    'Wrap the memory of a snowy walk and a joke only you two understand.',
    'Verschenke die Erinnerung an einen Spaziergang im Schnee und an den Witz, den nur ihr versteht.',
    'Offrez le souvenir d’une balade sous la neige et d’une blague entre vous.',
    'Regala el recuerdo de un paseo por la nieve y una broma que solo entendéis.',
  ],
} as const;
type FilmText = {
  film: Record<keyof typeof phrases, string>;
  recipients: Record<ChristmasRecipient, { title: string; example: string }>;
};

export function fallbackFilmText(locale: MarketingLocale): FilmText {
  const i = { en: 0, de: 1, fr: 2, es: 3 }[locale];
  return {
    film: Object.fromEntries(
      Object.entries(phrases).map(([key, values]) => [key, values[i]]),
    ) as FilmText['film'],
    recipients: Object.fromEntries(
      Object.entries(gifts).map(([key, values]) => [
        key,
        {
          title: values[i],
          example: examples[key as ChristmasRecipient][i],
        },
      ]),
    ) as FilmText['recipients'],
  };
}

/**
 * Christmas films are often delivered days before they are opened, so the short
 * window runs to 27 December. The other events keep the 14 days in `phrases`.
 */
const CHRISTMAS_GUARANTEE = [
  'Don’t love it? Write to support@genfeed.ai within 48 hours of delivery, or by 27 December if that is later, and we remake your film once, free. Still not happy? Full refund.',
  'Nicht begeistert? Schreib innerhalb von 48 Stunden nach Lieferung an support@genfeed.ai, oder bis zum 27. Dezember, falls das später ist. Dann erstellen wir deinen Film einmal kostenlos neu. Immer noch nicht zufrieden? Volle Erstattung.',
  'Pas convaincu ? Écrivez à support@genfeed.ai dans les 48 heures suivant la livraison, ou jusqu’au 27 décembre si cette date est plus tardive, et nous refaisons votre film une fois, gratuitement. Toujours pas convaincu ? Remboursement intégral.',
  '¿No te encanta? Escribe a support@genfeed.ai en las 48 horas posteriores a la entrega, o hasta el 27 de diciembre si esa fecha es posterior, y rehacemos tu película una vez, gratis. ¿Sigues sin estar contento? Reembolso completo.',
] as const;

const VALENTINES_TITLE = [
  'Your own Valentine’s film, starring you',
  'Euer eigener Valentinsfilm mit euch in den Hauptrollen',
  'Votre film de Saint-Valentin, avec vous dans le premier rôle',
  'Tu película de San Valentín, contigo en el papel protagonista',
] as const;

const OCCASION_TITLE = [
  'Your own film, starring you',
  'Euer eigener Film mit euch in den Hauptrollen',
  'Votre propre film, avec vous dans le premier rôle',
  'Tu propia película, contigo en el papel protagonista',
] as const;

/** The email notice of an event without an order date, which sends no deadline email. */
const UNDATED_NOTICE = [
  'We’ll email your private preview link and up to three reminders. Unsubscribe at any time. Unpurchased previews are deleted after 12 months.',
  'Du erhältst deinen privaten Vorschaulink und bis zu drei Erinnerungen. Jederzeit abbestellbar. Ungekaufte Vorschauen werden nach 12 Monaten gelöscht.',
  'Vous recevrez votre lien privé et jusqu’à trois rappels. Désabonnement à tout moment. Les aperçus sans achat sont effacés après 12 mois.',
  'Te enviaremos el enlace privado y hasta tres recordatorios. Puedes darte de baja cuando quieras. Las vistas previas sin compra se eliminan a los 12 meses.',
] as const;

/** The recipients of every event but Christmas, which has its own. */
const recipientLabels: Record<
  Exclude<FilmRecipient, 'everything'>,
  readonly string[]
> = {
  partner: [
    'For your partner',
    'Für deine große Liebe',
    'Pour votre moitié',
    'Para tu pareja',
  ],
  friends: [
    'For your best friend',
    'Für deine beste Freundin oder deinen besten Freund',
    'Pour votre meilleur ami ou meilleure amie',
    'Para tu mejor amigo o amiga',
  ],
  abroad: [
    'For someone you love who lives far away',
    'Für einen lieben Menschen, der weit weg wohnt',
    'Pour un proche qui vit loin de vous',
    'Para alguien a quien quieres y que vive lejos',
  ],
  kids: [
    'For your children',
    'Für deine Kinder',
    'Pour vos enfants',
    'Para tus hijos',
  ],
  parents: [
    'For your parents',
    'Für deine Eltern',
    'Pour vos parents',
    'Para tus padres',
  ],
  grandparents: [
    'For your grandparents',
    'Für deine Großeltern',
    'Pour vos grands-parents',
    'Para tus abuelos',
  ],
  siblings: [
    'For your brother or sister',
    'Für deinen Bruder oder deine Schwester',
    'Pour votre frère ou votre sœur',
    'Para tu hermano o hermana',
  ],
  family: [
    'For the whole family',
    'Für die ganze Familie',
    'Pour toute la famille',
    'Para toda la familia',
  ],
  host: [
    'For your host',
    'Für deine Gastgeber',
    'Pour vos hôtes',
    'Para tus anfitriones',
  ],
  mum: ['For your mother', 'Für Mama', 'Pour maman', 'Para mamá'],
  dad: ['For your father', 'Für Papa', 'Pour papa', 'Para papá'],
  couple: [
    'For the newlyweds',
    'Für das Brautpaar',
    'Pour les jeunes mariés',
    'Para los recién casados',
  ],
  colleague: [
    'For a colleague',
    'Für eine Kollegin oder einen Kollegen',
    'Pour un ou une collègue',
    'Para un compañero o compañera de trabajo',
  ],
};

declare const __CHRISTMAS_FILM_TEXT__: string;
const imported: Record<MarketingLocale, FilmText> | undefined =
  typeof __CHRISTMAS_FILM_TEXT__ === 'string'
    ? JSON.parse(__CHRISTMAS_FILM_TEXT__)
    : undefined;

/**
 * The order flow's words are the same for every event: only its title and its
 * recipients name one. `gift` and `example` belong to the Christmas page.
 */
export function filmCopy(
  locale: MarketingLocale,
  slug: EventSlug = 'christmas',
) {
  const i = { en: 0, de: 1, fr: 2, es: 3 }[locale];
  const copy = imported?.[locale];
  const gift = (key: ChristmasRecipient) =>
    copy?.recipients[key].title ?? gifts[key][i];
  const isChristmas = slug === 'christmas';
  const labels: Partial<Record<FilmRecipient, readonly string[]>> = isChristmas
    ? gifts
    : recipientLabels;
  const own: Partial<Record<keyof typeof phrases, string>> = isChristmas
    ? { guarantee: CHRISTMAS_GUARANTEE[i] }
    : slug === 'valentines-day'
      ? { title: VALENTINES_TITLE[i] }
      : { title: OCCASION_TITLE[i], notice: UNDATED_NOTICE[i] };
  return {
    t: (key: keyof typeof phrases) =>
      own[key] ?? copy?.film[key] ?? phrases[key][i],
    gift,
    /** The questionnaire's option for one of the event's recipients. */
    recipient: (key: FilmRecipient) =>
      (isChristmas && copy?.recipients[key as ChristmasRecipient]?.title) ||
      (labels[key]?.[i] ?? key),
    example: (key: ChristmasRecipient) =>
      copy?.recipients[key].example ?? examples[key][i],
  };
}
