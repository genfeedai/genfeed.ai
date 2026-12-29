import type { PricingCopyBuilder, ScanLimitToken } from './pricing-types';

function scanLimit(limit: ScanLimitToken): string {
  if (limit === null) return 'Ilimitado';
  if (limit.per === 'week') return `${limit.max} a la semana`;
  if (limit.per === 'day') return `${limit.max} al día`;
  return `${limit.max} cada ${limit.hours} horas`;
}

function freeScans(limit: ScanLimitToken): string {
  if (limit === null) {
    return 'Análisis ilimitados de tendencias y de anuncios de la competencia';
  }
  const window =
    limit.per === 'week'
      ? 'a la semana'
      : limit.per === 'day'
        ? 'al día'
        : `cada ${limit.hours} horas`;
  return `${limit.max} análisis de tendencias y ${limit.max} de anuncios de la competencia ${window}`;
}

export const buildPricingCopyEs: PricingCopyBuilder = (t) => {
  const payg = 'Pago por uso';
  const trialOffer = `No hay créditos gratuitos. Empieza con ${t.usd(t.starterPayUsd)}: te da ${t.usd(t.starterValueUsd)} en créditos, y Genfeed escribe con ellos tus primeras publicaciones de X, Instagram y LinkedIn mientras lee tu marca.`;
  const term =
    t.launch === null
      ? null
      : `${t.launch.months} meses a ${t.usd(t.launch.launchPrice)}, y después ${t.usd(t.launch.price)}`;
  const proWithPrice = `${t.proName} (${t.usd(t.proPrice)}/mes)`;
  const teamWithPrice = `${t.teamName} (${t.usd(t.teamPrice)}/mes)`;
  const scaleWithPrice = `${t.scaleName} (${t.usd(t.scalePrice)}/mes)`;

  return {
    compare: {
      featureHeader: 'Función',
      included: 'Incluido',
      labels: {
        adScans: 'Análisis de anuncios de la competencia',
        agentModel: 'Modelo del agente',
        api: 'Solicitudes a la API',
        brands: 'Marcas y canales',
        byok: 'Tu propia clave',
        credits: 'Créditos incluidos / mes',
        inbox: 'Bandeja de entrada y flujos de trabajo',
        playTrends: 'Reproducir vídeos de tendencia en Genfeed',
        postsPerDay: 'Publicaciones al día, por cuenta',
        quality: 'Todos los niveles de calidad, Ultra incluido',
        rescan: 'Competidores vigilados reanalizados para ti',
        saveRemix: 'Guardar y remezclar lo que encuentra un análisis',
        seats: 'Plazas',
        storage: 'Almacenamiento de vídeos sin publicar',
        training: 'Entrenamiento del modelo de marca',
        trendScans: 'Análisis de tendencias de tu nicho',
        trendsFeed: 'Feed de tendencias del mercado',
        workspaces: 'Espacios de trabajo de clientes',
      },
      title: 'Compara los planes',
      words: {
        afterTopUp: 'Tras una recarga',
        apiPerMinute: (rate) => `${rate}/min`,
        custom: 'A medida',
        days: (count) => `${count} días`,
        default: 'Predeterminado',
        number: t.fmt,
        postsAfterTopUp: (count) => `${count} tras una recarga`,
        postsRange: (min, max) => `${min} a ${max}`,
        scans: scanLimit,
        unlimited: 'Ilimitado',
        yourChoice: 'A tu elección',
      },
    },
    cta: {
      connectAgent: 'Conectar un agente',
      related: [
        {
          description: 'Todo lo que Genfeed crea, planifica y publica.',
          href: '/features',
          label: 'Funciones',
        },
        {
          description: 'Respuestas a las preguntas más habituales.',
          href: '/faq',
          label: 'FAQ',
        },
        {
          description: 'La API, la CLI y el servidor MCP, con ejemplos.',
          href: '/developers',
          label: 'Para desarrolladores',
        },
      ],
      relatedTitle: 'Sigue explorando',
      signUp: 'Empezar',
      title: `Configura tu marca gratis y empieza con ${t.usd(t.starterPayUsd)}.`,
    },
    doneWithYou: {
      cta: 'Reservar una llamada',
      includes: [
        'Contenido cada día',
        'Llamada semanal de resumen',
        'Revisión mensual de KPI',
        'Mínimo de 3 meses',
        'Uso y anuncios aparte',
      ],
      name: 'Hecho contigo',
    },
    faq: {
      items: [
        { answer: trialOffer, question: '¿Cómo empiezo?' },
        {
          answer: `Más análisis de tu nicho y de los anuncios de la competencia: ${scanLimit(t.scans.creator)} con Creator, ${scanLimit(t.scans.pro)} con Pro, ${scanLimit(t.scans.team)} con Team y ${scanLimit(t.scans.scale)} con Scale, frente a ${scanLimit(t.scans.free)} con ${payg}. Un plan también reanaliza a los competidores que vigilas, reproduce vídeos de tendencia dentro de Genfeed y añade la bandeja de entrada, los flujos de trabajo, más publicaciones al día y la elección del modelo de tu agente. Guardar y remezclar lo que encuentra un análisis está abierto a todas las cuentas.`,
          question: '¿Qué desbloquea un plan?',
        },
        {
          answer:
            'Ves el precio de cada trabajo en créditos antes de que se ejecute. Los créditos vienen con tu plan o de una recarga de pago por uso.',
          question: '¿Cómo funcionan los créditos?',
        },
        ...(term === null
          ? []
          : [
              {
                answer: `${term}.`,
                question: `¿Cuánto dura el precio de lanzamiento de ${t.proName}?`,
              },
            ]),
        {
          answer: `Los vídeos que no has publicado se conservan ${t.retentionPaygDays} días con pago por uso y ${t.retentionSubscriptionDays} días con una suscripción. Un vídeo asociado a una publicación programada, en pausa, en proceso de publicación, publicada o fallida se conserva. Un vídeo asociado solo a un borrador o a una publicación cancelada u omitida no se conserva. Las imágenes no se ven afectadas. Descarga un vídeo antes de que caduque para conservarlo.`,
          question: '¿Cuánto tiempo se guardan mis vídeos?',
        },
        {
          answer:
            'Sí para imágenes, vídeo y voz, o deja que lo decida el enrutamiento automático. Con un plan también eliges el modelo con el que piensa tu agente.',
          question: '¿Elijo yo el modelo de IA?',
        },
        {
          answer:
            'Sí. Conecta Claude, ChatGPT, Codex, Cursor o cualquier cliente MCP. Tu agente redacta y programa con el contexto de tu marca, y tú revisas y publicas en el panel. Tu agente también puede generar imágenes, vídeo y audio.',
          question: '¿Puedo usar mi propio agente?',
        },
        {
          answer: `Sí, en todos los planes. ${t.creatorName}, ${t.proName}, ${t.teamName} y ${t.scaleName} tienen límites más altos.`,
          question: '¿Hay una API?',
        },
      ],
      title: 'Preguntas',
    },
    trialOffer,
    jsonLd: {
      description: `Configura tu marca gratis y empieza con ${t.usd(t.starterPayUsd)}. ${proWithPrice} añade todas las apps y créditos mensuales. ${scaleWithPrice} añade plazas ilimitadas y espacios de trabajo de clientes para agencias. Hecho contigo cuesta desde ${t.usd(t.doneWithYouMonthlyPrice)}/mes con un mínimo de 3 meses, y gestionamos tu contenido contigo.`,
      name: 'Precios de Genfeed',
      offers: {
        enterprise:
          'Plan Enterprise con condiciones de producción a medida, límites de API personalizados y soporte dedicado.',
        payg: 'Créditos que se pagan por resultado, sin cuota mensual. Compra paquetes de créditos para imágenes, vídeo, voz y artículos.',
        creator: `Para creadores individuales: las apps de pago, ${t.fmt(t.creatorCredits)} créditos al mes, exportaciones limpias y el modelo de agente que elijas.`,
        pro: `Para creadores y marcas individuales: todas las apps, una reserva de ${t.fmt(t.proCredits)} créditos, exportaciones limpias y el modelo de agente que elijas.`,
        team: `Para equipos pequeños y agencias: ${t.fmt(t.teamSeats)} plazas, ${t.fmt(t.teamWorkspaces)} espacios de trabajo de clientes, una reserva compartida de ${t.fmt(t.teamCredits)} créditos y límites de API más altos.`,
        scale: `Para agencias: plazas y espacios de trabajo de clientes ilimitados, una reserva compartida de ${t.fmt(t.scaleCredits)} créditos, exportaciones limpias, entrenamiento del modelo de marca y límites de API más altos.`,
      },
      productDescription:
        'El estudio de contenido que manejas desde tu propio agente: crea, revisa, publica y mide vídeos, imágenes, voz y contenido de marketing.',
    },
    meta: {
      description: `${proWithPrice} para creadores, ${teamWithPrice} para equipos pequeños, ${scaleWithPrice} para agencias, Hecho contigo desde ${t.usd(t.doneWithYouMonthlyPrice)}/mes, tras una llamada.`,
      title: 'Precios: Creator, Pro, Team, Scale y pago por uso',
    },
    outputs: {
      creditsRange: (credits, maxCredits) =>
        maxCredits === undefined
          ? `${t.fmt(credits)} créditos`
          : `${t.fmt(credits)}–${t.fmt(maxCredits)} créditos`,
      labels: [
        'Imagen (1K–2K)',
        'Imagen (4K)',
        'Vídeo corto (8 s)',
        'Clip con avatar (4 s)',
        'Locución (1.000 caracteres)',
        'Artículo / publicación SEO',
      ],
      note: (markupPercent) =>
        `Los precios de las imágenes son para FLUX.3 y los de vídeo para MiniMax H3 en 768P y 2K, sin vídeo de referencia. Los demás modelos se tarifican por modelo al precio del proveedor más un ${markupPercent === null ? 'margen fijo' : `${markupPercent} %`}, y Studio muestra los créditos exactos antes de ejecutar.`,
      priceInStudio: 'En Studio',
      pricedByLength: 'Según la longitud',
      title: 'Cuánto cuestan los resultados',
    },
    planCtas: {
      creator: `Empezar con ${t.creatorName}`,
      payg: 'Comprar créditos',
      pro: `Empezar con ${t.proName}`,
      scale: `Empezar con ${t.scaleName}`,
      team: `Empezar con ${t.teamName}`,
    },
    planFeatures: {
      creator: [
        `Análisis de tendencias y de anuncios de la competencia: ${scanLimit(t.scans.creator)} cada uno`,
        'Bandeja de entrada y flujos de trabajo',
        `${t.postsMin} a ${t.postsMax} publicaciones al día por cuenta`,
        'Elección del modelo del agente',
        `${t.fmt(t.apiRateCreator)} solicitudes a la API/min`,
      ],
      payg: [
        freeScans(t.scans.free),
        '1 plaza, 1 espacio de trabajo',
        'Marcas y canales ilimitados',
        `${t.fmt(t.apiRateFree)} solicitudes a la API/min`,
      ],
      pro: [
        `Análisis de tendencias de tu nicho: ${scanLimit(t.scans.pro)}`,
        `Análisis de anuncios de la competencia: ${scanLimit(t.scans.pro)}`,
        'Competidores vigilados reanalizados para ti',
        'Reproduce vídeos de tendencia en Genfeed',
        'Bandeja de entrada y flujos de trabajo',
        `${t.postsMin} a ${t.postsMax} publicaciones al día por cuenta`,
        'Elige el modelo de tu agente',
        'Tu propia clave',
      ],
      scale: [
        `Análisis de tendencias y de anuncios de la competencia: ${scanLimit(t.scans.scale)} cada uno`,
        `Todo lo de ${t.teamName}`,
        'Plazas y espacios de trabajo de clientes ilimitados',
        'Entrenamiento del modelo de marca',
        `${t.fmt(t.apiRateScale)} solicitudes a la API/min`,
      ],
      team: [
        `Análisis de tendencias y de anuncios de la competencia: ${scanLimit(t.scans.team)} cada uno`,
        `Todo lo de ${t.proName}`,
        `${t.fmt(t.teamSeats)} plazas`,
        `${t.fmt(t.teamWorkspaces)} espacios de trabajo de clientes`,
        `${t.fmt(t.apiRateTeam)} solicitudes a la API/min`,
      ],
    },
    plans: {
      creditsIncluded: (credits) => `${t.fmt(credits)} créditos incluidos`,
      customCreditTerms: 'Condiciones de créditos a medida',
      enterpriseLink:
        '¿Condiciones a medida? Habla con nosotros sobre Enterprise',
      from: 'Desde',
      getStarted: 'Empezar',
      launchBadge: 'Precio de lanzamiento',
      launchTerm: term,
      monthlySubscription: 'Suscripción mensual',
      noMonthlyFee: 'Sin cuota mensual',
      paygName: payg,
      perMonth: '/mes',
      topUpFrom: `Recarga desde ${t.usd(t.paygMinPurchase)}`,
      retainer: 'Acompañamiento',
    },
    title: 'Precios',
  };
};
