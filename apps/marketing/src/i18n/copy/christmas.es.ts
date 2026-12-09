import type { ChristmasCopy } from './christmas-types';

export const CHRISTMAS_COPY_ES: ChristmasCopy = {
  band: {
    cta: 'Crear mis fotos',
    titleLines: ['Tus fotos de Navidad', 'empiezan con una foto'],
  },
  checkout: {
    emailError: 'Escribe tu correo para que podamos enviarte las fotos',
    emailLabel: 'Correo para tus fotos',
    emailPlaceholder: 'tu@ejemplo.com',
    failed: 'El pago no se inició. Inténtalo de nuevo.',
    note: 'Pago seguro con Stripe. No necesitas cuenta: tus fotos se crean tras el pago y el enlace llega por correo.',
    order: 'Fotos de Navidad',
    pay: 'Pagar {price}',
    paying: 'Te llevamos al pago',
    title: 'Pago',
  },
  count: {
    looksMany: '{n} looks',
    looksOne: '{n} look',
    photosMany: '{n} fotos',
    photosOne: '{n} foto',
  },
  flow: { back: 'Atrás', close: 'Cerrar', step: 'Paso {n} de 3' },
  footer: {
    privacy: 'Privacidad',
    resend: '¿Ya compraste? Recibe tu enlace otra vez',
    terms: 'Términos',
  },
  genfeed: {
    body: 'Genfeed es el agente de contenido detrás de estas fotos. Crea imágenes, vídeos y publicaciones para tu marca y las publica por ti.',
    cta: 'Descubre Genfeed',
    kicker: 'Hecho con Genfeed',
    title: 'Del brief al feed',
  },
  hero: {
    cta: 'Crear mis fotos',
    kicker: 'Fotos de Navidad',
    lead: 'Sube una foto. Elige tus looks. Descarga y comparte.',
    priceNote: 'Desde {price} · pago único · sin suscripción',
    title: 'Tu foto, lista para Navidad',
    yourPhoto: 'Tu foto',
  },
  how: {
    steps: [
      { body: 'Una foto nítida de ti', title: 'Sube una foto' },
      { body: 'Cada look te da {n} fotos', title: 'Elige tus looks' },
      {
        body: 'Tu enlace privado llega por correo',
        title: 'Descarga y comparte',
      },
    ],
    title: 'Cómo funciona',
  },
  looks: {
    items: {
      'christmas-card': {
        description: 'Retrato de estudio en rojo y dorado',
        label: 'Tarjeta de Navidad',
      },
      'christmas-fireside': {
        description: 'Luz cálida, manta de punto',
        label: 'Junto a la chimenea',
      },
      'christmas-santa-hat-selfie': {
        description: 'Alegre, divertido, hecho para compartir',
        label: 'Selfie con gorro de Papá Noel',
      },
      'christmas-snow-globe': {
        description: 'Tú dentro de una escena de invierno',
        label: 'Bola de nieve',
      },
      'christmas-ugly-sweater': {
        description: 'El favorito del chat familiar',
        label: 'Jersey navideño feo',
      },
      'christmas-winter-walk': {
        description: 'Calle nevada al anochecer',
        label: 'Paseo de invierno',
      },
    },
    sub: 'Cada look te da {n} fotos',
    title: 'Convierte tu foto en Navidad con un toque',
  },
  looksStep: {
    continue: 'Continuar',
    oneTime: 'Pago único',
    sub: 'Cada look te da {n} fotos',
    title: 'Elige tus looks',
  },
  meta: {
    description:
      'Sube una foto, elige tus looks de Navidad y recibe tus fotos por correo. Pago único, sin cuenta, sin suscripción.',
    title: 'Fotos de Navidad a partir de una foto',
  },
  nav: { cta: 'Crear mis fotos' },
  photos: {
    addFailed: 'No pudimos iniciar el pago. Inténtalo de nuevo.',
    addMore: 'Añadir más looks',
    addMoreBody:
      'Añade cualquier look por {price}. La misma foto, sin subir otra.',
    addMoreTitle: '¿Quieres más looks?',
    badge: 'Enlace privado',
    claim: 'Abrir en Genfeed',
    claimBody:
      'Opcional. Abre tus fotos en una cuenta gratuita de Genfeed con una biblioteca. No se crea nada hasta que lo toques.',
    claimFailed: 'No pudimos enviar el enlace. Inténtalo de nuevo.',
    claimSentBody:
      'Enviamos un enlace de un solo uso a {email}. Ábrelo y tus fotos estarán en tu Biblioteca de Genfeed.',
    claimSentTitle: 'Revisa tu correo',
    claimTitle: 'Guárdalas en Genfeed',
    copied: 'Enlace copiado',
    copyLink: 'Copiar enlace',
    discoverBody:
      'Crea imágenes, vídeos y publicaciones para tu marca y publícalos.',
    discoverCta: 'Descubre Genfeed',
    discoverTitle: 'Crea más con Genfeed',
    download: 'Descargar todo',
    downloadSaved: 'Guardando tus fotos',
    expiredBody:
      'Este enlace ha terminado. Crea un nuevo conjunto de fotos cuando quieras.',
    expiredTitle: 'Este enlace ha terminado',
    failedLook: 'Este look no se completó. Te escribiremos cuando esté listo.',
    generating: 'Creando tus fotos',
    generatingBody: 'Tarda uno o dos minutos. La página se actualiza sola.',
    heading: 'Tus fotos de Navidad',
    loadFailed:
      'No pudimos abrir esta página. Revisa el enlace o inténtalo de nuevo.',
    lostLink: '¿Perdiste el enlace? Te lo enviamos otra vez a tu correo.',
    meta: '{photos} · disponibles hasta el {date}',
    onlyLink: 'Solo las personas con este enlace pueden abrir esta página.',
    pickNone: 'Ya tienes todos los looks',
    saveAll: 'Guardar fotos',
    share: 'Compartir',
    shareNative: 'Compartir con…',
    shareText: 'Mis fotos de Navidad',
    shareTitle: 'Comparte tus fotos',
    shareWhatsapp: 'WhatsApp',
  },
  pricing: {
    allLooks: 'Los {n} looks, {photos}',
    note: 'Pago único. Sin suscripción, sin cuenta.',
    oneLook: '1 look, {photos}',
    someLooks: '{n} looks, {photos}',
    title: 'Paga una vez',
  },
  resend: {
    body: 'Escribe el correo que usaste al pagar. Si encontramos una compra, enviamos el enlace otra vez.',
    emailError: 'Escribe el correo que usaste al pagar',
    emailLabel: 'Correo',
    send: 'Enviar mi enlace',
    sent: 'Si encontramos una compra, el enlace va de camino.',
    title: 'Recibe tu enlace otra vez',
  },
  thanks: {
    failed:
      'Algo salió mal al crear tus fotos. Te escribiremos en cuanto estén listas.',
    body: 'Estamos creando tus fotos. El enlace llega a {email}.',
    heading: 'Revisa tu correo',
    keepOpen:
      'Quédate en esta página o ciérrala. Enviamos el enlace en ambos casos.',
    noSession: 'No encontramos este pago. Busca el enlace en tu correo.',
    paid: 'Pago recibido',
    readyBody: 'Tu enlace privado está listo. También lo enviamos a {email}.',
    readyHeading: 'Tus fotos están listas',
    steps: ['Leyendo tu foto', 'Dando estilo a tus looks', 'Últimos retoques'],
    unknown: 'dirección ilegible',
  },
  upload: {
    badType: 'Usa una foto JPEG, PNG o WebP.',
    change: 'Cambiar foto',
    choose: 'Elegir una foto',
    chooseHint: 'Desde tu carrete o la cámara',
    failed: 'No pudimos subir esa foto. Prueba con otra.',
    next: 'Elegir mis looks',
    sub: 'Una foto nítida de ti funciona mejor',
    tips: [
      'De frente a la cámara, con buena luz',
      'Solo tú en la imagen',
      'Sin gafas de sol ni filtros fuertes',
    ],
    title: 'Añade tu foto',
    tooBig: 'Esa foto pesa más de 10 MB. Prueba con una más ligera.',
    uploading: 'Subiendo tu foto',
  },
};
