import type { ChristmasCopy } from './christmas-types';

export const CHRISTMAS_COPY_FR: ChristmasCopy = {
  band: {
    cta: 'Créer mes photos',
    titleLines: ['Vos photos de Noël', 'commencent par une photo'],
  },
  checkout: {
    emailError: 'Saisissez votre e-mail pour recevoir vos photos',
    emailLabel: 'E-mail pour recevoir vos photos',
    emailPlaceholder: 'vous@exemple.com',
    failed: 'Le paiement n’a pas démarré. Réessayez.',
    note: 'Paiement sécurisé par Stripe. Aucun compte requis : vos photos sont créées après le paiement et le lien arrive par e-mail.',
    order: 'Photos de Noël',
    pay: 'Payer {price}',
    paying: 'Redirection vers le paiement',
    title: 'Paiement',
  },
  count: {
    looksMany: '{n} looks',
    looksOne: '{n} look',
    photosMany: '{n} photos',
    photosOne: '{n} photo',
  },
  flow: { back: 'Retour', close: 'Fermer', step: 'Étape {n} sur 3' },
  footer: {
    privacy: 'Confidentialité',
    resend: 'Déjà acheté ? Recevoir à nouveau votre lien',
    terms: 'Conditions',
  },
  genfeed: {
    cta: 'Découvrir Genfeed',
    kicker: 'Réalisé avec Genfeed',
  },
  hero: {
    cta: 'Créer mes photos',
    kicker: 'Photos de Noël',
    lead: 'Envoyez une photo. Choisissez vos looks. Téléchargez et partagez.',
    priceNote: 'À partir de {price} · paiement unique · sans abonnement',
    title: 'Votre photo, prête pour Noël',
    yourPhoto: 'Votre photo',
  },
  how: {
    steps: [
      { body: 'Une photo nette de vous', title: 'Envoyez une photo' },
      {
        body: 'Choisissez votre pack et vos looks préférés',
        title: 'Choisissez vos looks',
      },
      {
        body: 'Votre lien privé arrive par e-mail',
        title: 'Téléchargez et partagez',
      },
    ],
    title: 'Comment ça marche',
  },
  looks: {
    items: {
      'christmas-card': {
        description: 'Portrait de studio rouge et or',
        label: 'Carte de Noël',
      },
      'christmas-fireside': {
        description: 'Lumière chaude, plaid en laine',
        label: 'Coin du feu',
      },
      'christmas-santa-hat-selfie': {
        description: 'Joyeux, ludique, fait pour être partagé',
        label: 'Selfie bonnet de Père Noël',
      },
      'christmas-snow-globe': {
        description: 'Vous dans une scène d’hiver',
        label: 'Boule à neige',
      },
      'christmas-ugly-sweater': {
        description: 'Le favori du groupe de famille',
        label: 'Pull de Noël moche',
      },
      'christmas-winter-walk': {
        description: 'Rue enneigée au crépuscule',
        label: 'Balade d’hiver',
      },
    },
    sub: 'Vos photos sont réparties sur les looks choisis',
    title: 'Transformez votre photo en Noël d’un seul geste',
  },
  looksStep: {
    continue: 'Continuer',
    oneTime: 'Paiement unique',
    title: 'Choisissez vos looks',
    packTitle: 'Combien de photos ?',
    pickUpTo: 'Choisissez jusqu’à {n}. Nous répartissons vos photos entre eux.',
    popular: 'Le plus choisi',
  },
  meta: {
    description:
      'Envoyez une photo, choisissez vos looks de Noël et recevez vos photos par e-mail. Paiement unique, sans compte, sans abonnement.',
    title: 'Photos de Noël à partir d’une photo',
  },
  nav: { cta: 'Créer mes photos' },
  photos: {
    addFailed: 'Le paiement n’a pas pu démarrer. Réessayez.',
    addMore: 'Ajouter des looks',
    addMoreBody: 'Prenez un autre pack pour la même photo. Sans nouvel envoi.',
    addMoreTitle: 'Envie de plus de looks ?',
    badge: 'Lien privé',
    claim: 'Ouvrir dans Genfeed',
    claimBody:
      'Facultatif. Ouvrez vos photos dans un compte Genfeed gratuit avec une bibliothèque. Rien n’est créé tant que vous n’appuyez pas.',
    claimFailed: "Nous n'avons pas pu envoyer le lien. Réessayez.",
    claimSentBody:
      'Nous avons envoyé un lien à usage unique à {email}. Ouvrez-le et vos photos sont dans votre Bibliothèque Genfeed.',
    claimSentTitle: 'Vérifiez vos e-mails',
    claimTitle: 'Gardez-les dans Genfeed',
    copied: 'Lien copié',
    copyLink: 'Copier le lien',
    discoverCta: 'Découvrir Genfeed',
    download: 'Tout télécharger',
    downloadSaved: 'Enregistrement de vos photos',
    expiredBody:
      'Ce lien est terminé. Créez un nouvel ensemble de photos quand vous voulez.',
    expiredTitle: 'Ce lien est terminé',
    failedLook:
      'Ce look n’a pas abouti. Nous vous écrirons dès qu’il sera prêt.',
    generating: 'Création de vos photos',
    generatingBody:
      'Cela prend une minute ou deux. La page se met à jour toute seule.',
    heading: 'Vos photos de Noël',
    loadFailed:
      'Nous n’avons pas pu ouvrir cette page. Vérifiez le lien ou réessayez.',
    lostLink: 'Lien perdu ? Nous le renvoyons à votre e-mail.',
    meta: '{photos} · disponibles jusqu’au {date}',
    onlyLink: 'Seules les personnes qui ont ce lien peuvent ouvrir cette page.',
    saveAll: 'Enregistrer les photos',
    share: 'Partager',
    shareNative: 'Partager avec…',
    shareText: 'Mes photos de Noël',
    shareTitle: 'Partagez vos photos',
    shareWhatsapp: 'WhatsApp',
  },
  pricing: {
    note: 'Paiement unique. Sans abonnement, sans compte.',
    title: 'Payez une fois',
  },
  resend: {
    body: 'Saisissez l’e-mail utilisé au paiement. Si nous trouvons un achat, nous renvoyons le lien.',
    emailError: 'Saisissez l’e-mail utilisé au paiement',
    emailLabel: 'E-mail',
    send: 'Envoyer mon lien',
    sent: 'Si nous trouvons un achat, le lien est en route.',
    title: 'Recevoir à nouveau votre lien',
  },
  thanks: {
    failed:
      'Un problème est survenu pendant la création de vos photos. Nous vous écrivons dès qu’elles sont prêtes.',
    body: 'Regardez-les apparaître. Nous envoyons aussi votre lien privé à {email}.',
    heading: 'Vérifiez vos e-mails',
    noSession:
      'Nous n’avons pas trouvé ce paiement. Cherchez le lien dans vos e-mails.',
    readyBody:
      'Vos photos sont prêtes. Nous avons aussi envoyé votre lien privé à {email}.',
    readyHeading: 'Vos photos sont prêtes',
    unknown: 'adresse illisible',
    makingHeading: 'Création de vos photos',
    progress: '{done} photos prêtes sur {total}',
    failedPhoto: 'Celle-ci n’a pas abouti. Nous vous écrivons.',
  },
  upload: {
    badType: 'Utilisez une photo JPEG, PNG ou WebP.',
    camera: 'Prendre une photo',
    change: 'Changer de photo',
    choose: 'Choisir une photo',
    chooseHint: 'Depuis vos photos',
    failed: 'Nous n’avons pas pu envoyer cette photo. Essayez-en une autre.',
    next: 'Choisir mes looks',
    sub: 'Une photo nette de vous donne les meilleurs résultats',
    tips: [
      'Face à l’appareil, bien éclairé',
      'Vous seul dans le cadre',
      'Sans lunettes de soleil ni filtre marqué',
    ],
    title: 'Ajoutez votre photo',
    tooBig: 'Cette photo dépasse 10 Mo. Essayez-en une plus légère.',
    uploading: 'Envoi de votre photo',
  },
};
