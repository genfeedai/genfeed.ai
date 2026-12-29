import { PLAN_COPY } from '@genfeedai/pricing';
import type { HomeCopy } from './home-types';

export const HOME_COPY_ES: HomeCopy = {
  agentFamilies: {
    Claude: 'Chat, Cowork o Code',
    'Gemini CLI': 'Instala la extensión de la CLI',
    Grok: 'Chat o Grok Bot',
    Hermes: 'Escritorio o terminal',
    'Meta Muse': 'Conecta desde un chat',
    OpenAI: 'ChatGPT o Codex',
    OpenClaw: 'Playbook y configuración de MCP',
    Cursor: 'Conecta en tu editor',
  },
  agents: {
    body: 'Añade Genfeed por MCP y trabaja donde ya trabajas. El panel es donde revisas los borradores, publicas y ves qué funcionó.',
    title: 'Empieza en tu agente',
    appOnlyNote:
      'Los canales de YouTube conectados funcionan solo en la aplicación de Genfeed. Sus datos y acciones están excluidos de nuestro servidor MCP, de la API externa y de los conectores para agentes de IA.',
  },
  asks: {
    body: 'Empieza con un brief o una referencia. Genfeed crea borradores con el contexto de tu marca. Revísalos y publica en tus canales conectados.',
    cta: 'Ver qué hace el agente',
    prompts: [
      {
        ask: 'Hazme una presentación de TikTok sobre este producto',
        hrefLabel: 'Para creadores',
        result:
          'Seis borradores de diapositivas, un gancho, un texto y una llamada a la acción, listos para revisar.',
      },
      {
        ask: 'Veinte variantes de anuncio para este cliente, en 9:16 y 1:1',
        hrefLabel: 'Para agencias',
        result:
          'Un lote en cada formato, con la marca del cliente, a la espera de revisión antes de publicar nada.',
      },
      {
        ask: 'Convierte este vídeo en un artículo y publícalo',
        hrefLabel: 'Para fundadores',
        result:
          'Un borrador de artículo con tu voz y una portada generada, listos para revisar.',
      },
      {
        ask: 'Lleva este personaje durante un mes',
        hrefLabel: 'Para influencers de IA',
        result:
          'Un mes de publicaciones con un solo rostro y una sola voz, listas para revisar y programar.',
      },
      {
        ask: 'Crea cinco enfoques para esta campaña',
        hrefLabel: 'Para marketers',
        result:
          'Cinco enfoques listos para revisar, con los datos de rendimiento disponibles tras publicar.',
      },
      {
        ask: 'Fotografía este producto para todos los canales',
        hrefLabel: 'Para e-commerce',
        result:
          'Fotos, vídeo y textos para cada plataforma, a partir del producto que ya vendes.',
      },
    ],
    title: 'Pide el trabajo, no el archivo',
  },
  cta: { title: 'Empieza con un solo brief' },
  faq: { readAll: 'Leer todas las respuestas', title: 'Preguntas' },
  hero: {
    agentsLabel: 'Funciona con tu agente',
    body: 'Los agentes detectan tendencias, crean vídeo, imágenes, publicaciones y artículos con tu marca, publican en tus canales y miden lo que funciona.',
    connectAgent: 'Conectar un agente',
    copyPrompt: {
      copied: 'Copiado',
      errorMessage: 'No se pudo copiar. Inténtalo de nuevo.',
      label: 'Copiar prompt',
      successMessage: 'Prompt copiado. Pégalo en tu agente.',
    },
    start: (price) => `Empieza por ${price}`,
    signUp: 'Empezar',
    title: 'Tu estudio de contenido, dirigido por agentes',
    titleLead: 'Tu estudio de contenido, dirigido por',
    videoAlt:
      'Imágenes de creador generadas que se reproducen detrás del titular de Genfeed',
  },
  how: {
    askMock: {
      answer:
        'Hecho. Un artículo y cinco publicaciones te esperan en tu panel.',
      badges: ['1 artículo', '5 publicaciones', '1 imagen de portada'],
      prompt:
        'Convierte este vídeo en un artículo y una semana de publicaciones.',
    },
    body: 'Tu agente hace el trabajo. La memoria de marca, los borradores y los resultados viven en un solo panel.',
    connectMock: { connect: 'Conectar', connected: 'Conectado' },
    eyebrow: 'Cómo funciona',
    reviewRows: [
      { label: 'Artículo', state: 'Por revisar' },
      { label: 'Newsletter', state: 'Por revisar' },
      { label: 'Publicación de LinkedIn', state: 'Programada' },
      { label: 'Reel', state: 'Publicado' },
    ],
    steps: [
      {
        description:
          'Añade Genfeed a Claude, ChatGPT, Codex, Cursor o cualquier cliente MCP. Un solo inicio de sesión.',
        title: 'Conectar',
      },
      {
        description:
          'Dale el brief a tu agente con tus propias palabras, o suelta una referencia. Trabaja con el contexto de tu marca.',
        title: 'Pedir',
      },
      {
        description:
          'Abre el panel para aprobar borradores, publicar en tus canales y ver qué funcionó.',
        title: 'Revisar',
      },
    ],
    title: 'Conecta, pide, revisa',
  },
  loop: {
    body: 'Un generador te entrega un archivo. Genfeed gestiona todo el ciclo de todo tu contenido, para que el siguiente brief parta de lo que funcionó.',
    eyebrow: 'Lo que gestiona',
    scene: {
      again: 'Escribir otro',
      captions: {
        draft: 'Un borrador, escrito para tu marca',
        published: 'Publicado en cada canal',
        scheduled: 'El mismo post, programado',
      },
      channels: 'Canales',
      later: 'Programar',
      now: 'Ahora',
      schedule: 'Programar',
      scheduledFor: 'vie, 12 dic · 9:00',
      states: {
        draft: 'Borrador',
        published: 'Publicado',
        ready: 'Listo',
        scheduled: 'Programado',
      },
      when: 'Cuándo',
    },
    steps: [
      {
        description:
          'Parte de lo que funciona en tu mercado, no de una página en blanco.',
        title: 'Tendencias',
      },
      {
        description: 'Remézclalo en cada formato que publicas, con tu marca.',
        title: 'Crear',
      },
      {
        description: 'Revisa, programa y publica en tus canales conectados.',
        title: 'Publicar',
      },
      {
        description:
          'Mira qué publicaciones funcionaron y guarda las mejores en la memoria de tu marca.',
        title: 'Analítica',
      },
    ],
    title: 'No se detiene en el archivo',
  },
  market: {
    adsCaption: 'Anuncios: las mismas tendencias, con tu marca',
    ads: [
      { cta: 'Comprar ahora', headline: 'El glass skin empieza por el agua' },
      { cta: 'Ver el set', headline: 'Skin cycling, sin complicaciones' },
      { cta: 'Saber más', headline: 'Cuidado de la barrera para esta noche' },
    ],
    body: 'Mira qué está en tendencia en tu mercado y qué anuncios mantienen activos tus competidores. Elige uno y Genfeed lo remezcla con tu marca.',
    everyAccountBody: (freeScans) =>
      `El feed compartido de tendencias del mercado, un análisis de tendencias y un análisis de anuncios de la competencia propios (${freeScans} cada uno), y guardar y remezclar lo que encuentran.`,
    everyAccountTitle: 'Todas las cuentas',
    eyebrow: 'Antes del brief',
    planBody: (proScans, scaleScans) =>
      `Más análisis: ${proScans} con Pro, ${scaleScans} con Scale. Los competidores vigilados se reanalizan para ti, y los vídeos de tendencia se reproducen dentro de Genfeed.`,
    planTitle: 'Con un plan',
    remixedChip: 'Tu marca',
    remixedFrom: 'Remix de',
    remixAnother: 'Remezclar otra',
    seePlans: 'Ver planes',
    sendRemix: 'Enviar remix',
    title: 'Parte de lo que ya funciona',
    trendsCaption: 'Tendencias: lo que funciona en tu nicho',
    trendsLabel: 'Tendencia en cuidado de la piel',
  },
  meta: {
    description:
      'Genfeed es el estudio de contenido que manejas desde tu propio agente. Vídeo, imágenes, publicaciones, artículos, newsletters y voz, creados con tu marca, publicados y medidos.',
    title: 'Genfeed.ai | Tu estudio de contenido, dirigido por agentes',
  },
  outputs: [
    {
      alt: 'Fotografía de producto generada para una campaña de lanzamiento',
      label: 'Imágenes',
      title: 'Imágenes de producto y de campaña',
    },
    {
      alt: 'Vídeo corto generado, puesto en escena para una campaña de reels',
      label: 'Vídeo corto',
      title: 'Reels, TikToks y Shorts',
    },
    {
      alt: 'Creatividad publicitaria generada para una campaña de pago',
      label: 'Anuncios',
      title: 'Creatividades en cada formato',
    },
    {
      alt: 'Maquetación editorial generada para un artículo de formato largo',
      label: 'Artículos y newsletters',
      title: 'Formato largo, escrito y maquetado',
    },
    {
      alt: 'Clip de presentador generado para una pieza hablada de la campaña',
      label: 'Vídeo con presentador',
      title: 'Un rostro, una voz',
    },
    {
      alt: 'Producción de voz generada para una campaña de pódcast',
      label: 'Voz y audio',
      title: 'Locuciones y pódcasts',
    },
  ],
  priceLine: {
    link: 'Ver precios',
    text: (startPrice, startCredits) =>
      `Paga ${startPrice} y recibe ${startCredits} en créditos.`,
  },
  pricing: {
    subtitles: {
      creator: 'Creadores individuales',
      enterprise: 'Acompañamiento',
      payg: 'Solo créditos',
      pro: 'Marcas',
      scale: 'Agencias',
    },
    title: 'Cuánto cuesta',
    viewAll: 'Ver todos los planes',
  },
  product: {
    ads: {
      cta: 'Comprar ahora',
      destination: 'Cada formato, listo para la cuenta publicitaria',
      headline: 'Ocho horas de hidratación. Un solo paso.',
      label: 'Anuncios',
    },
    articles: {
      destination: 'Tu blog',
      dek: 'La piel seca rara vez es un problema de crema. Empieza un paso antes.',
      headline: 'Por qué la hidratación empieza antes que la crema',
      label: 'Artículos',
      readTime: '5 min de lectura',
    },
    badge: '8 borradores listos para revisar',
    body: 'Pide una vez y vuelve toda la campaña: vídeo, imágenes, anuncios, publicaciones, artículos, newsletters y voz. Con tu marca, a la medida de cada canal, lista para revisar.',
    eyebrow: 'No solo vídeo',
    images: {
      destination: 'Instagram, Pinterest, tu tienda',
      label: 'Imágenes',
    },
    opening: {
      adHeadline: 'Cuidado solar. Una pasada.',
      alts: {
        image: 'Una barra solar sobre arena cálida',
        presenter: 'Una presentadora tomando café en una cafetería luminosa',
        video: 'Una mano sostiene una barra solar en un coche al atardecer',
      },
      articles: {
        dek: 'Casi todos se la ponen una vez. La tarde es lo que se olvida.',
        headline: 'El paso solar que todo el mundo olvida',
        readTime: '4 min de lectura',
      },
      newsletters: {
        body: 'Hola Anna, la barra solar Dune sale el lunes. Cabe en el bolsillo.',
        cta: 'Ver la barra',
        preview: 'Una pasada, sin manchas.',
        subject: 'Cuidado solar de bolsillo',
      },
      posts: {
        professionalText:
          'La barra solar Dune sale el lunes. Cuidado solar que cabe en el bolsillo.',
        text: 'Una pasada y a la calle. La barra solar llega el lunes.',
      },
      request: 'Lanza la barra solar para el verano.',
    },
    newsletters: {
      body: 'Hola Anna, el sérum Dune Hydra sale el viernes. Esto es lo que lleva.',
      cta: 'Ver el sérum',
      destination: 'Tu lista',
      label: 'Newsletters',
      preview: 'Ocho horas de hidratación, en un solo paso.',
      subject: 'El sérum llega el viernes',
      subjectLabel: 'Asunto',
    },
    posts: {
      destination: 'X, LinkedIn, Threads',
      handle: '@maisondune',
      label: 'Publicaciones',
      name: 'Maison Dune',
      professionalText:
        'El sérum Dune Hydra sale el viernes. Ocho horas de hidratación, un paso.',
      text: 'Tu piel bebe primero. Ocho horas de hidratación en un solo paso. El viernes.',
    },
    presenter: {
      destination: 'Un rostro, una voz',
      label: 'Vídeo con presentador',
    },
    request: 'Lanza el sérum hidratante esta semana.',
    title: 'Un agente para todo tu contenido',
    video: {
      destination: 'Reels, TikTok, Shorts',
      label: 'Vídeo corto',
    },
    voice: {
      destination: 'Locuciones y pódcasts',
      label: 'Voz',
    },
    youAsked: 'Pediste',
  },
  providers: {
    body: (modelCount, providerCount) =>
      `Aquí figuran ${modelCount} modelos de ${providerCount} proveedores. Auto escoge uno que encaje con cada brief, o lo eliges tú. Desde ${PLAN_COPY.pro.name} puedes usar tus propias claves de proveedor.`,
    cta: 'Ver todos los modelos',
    title: 'Todos los modelos, en automático o a tu elección',
  },
};
