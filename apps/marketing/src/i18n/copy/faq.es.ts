import type { FaqCategoriesBuilder, FaqPageCopy } from './faq-types';

export const FAQ_PAGE_COPY_ES: FaqPageCopy = {
  contactUs: 'Contáctanos',
  description: 'Precios, funciones y cómo acceder a Genfeed',
  getStarted: 'Empezar',
  heading: 'Preguntas frecuentes',
  jumpTo: 'Ir a',
  keepExploring: 'Sigue explorando',
  metaDescription:
    'Encuentra respuestas sobre precios, funciones, generación de contenido con IA, acceso a plataformas y requisitos técnicos de Genfeed. Todo lo esencial.',
  metaTitle: 'FAQ: precios, funciones y acceso',
  related: [
    {
      description: 'Empieza gratis y paga por resultado.',
      href: '/pricing',
      label: 'Precios',
    },
    {
      description: 'Todo lo que Genfeed crea, planifica y publica.',
      href: '/features',
      label: 'Funciones',
    },
    {
      description: 'La API, la CLI y el servidor MCP, con ejemplos.',
      href: '/developers',
      label: 'Para desarrolladores',
    },
    {
      description: 'Lo que llegó en cada versión.',
      href: '/changelog',
      label: 'Registro de cambios',
    },
  ],
  signUpDesktop: 'Regístrate y responderemos todo durante la incorporación.',
  signUpMobile: 'Regístrate y responderemos durante la incorporación.',
  stillHaveQuestions: '¿Tienes más preguntas?',
  subheading: 'Todo lo que necesitas saber sobre Genfeed',
  title: 'FAQ',
};

export const buildFaqCategoriesEs: FaqCategoriesBuilder = (t) => ({
  contentCreation: {
    name: 'Creación de contenido',
    questions: [
      {
        answer:
          'Genfeed admite modelos de imagen, vídeo, texto, voz y música de varios proveedores. Los modelos disponibles dependen del formato, del despliegue y de los proveedores configurados. Puedes elegir un modelo en la app, dejar que tu agente elija uno o usar el enrutamiento automático cuando esté disponible.',
        question: '¿Qué modelos de IA usan?',
      },
      {
        answer:
          'El tiempo de generación depende del modelo, de la duración del resultado y de la cola del proveedor. Genfeed muestra el progreso del trabajo para que vuelvas al resultado cuando esté listo.',
        question: '¿Cuánto tarda en generarse el contenido?',
      },
      {
        answer:
          'Sí, todo el contenido generado se puede editar, descargar y personalizar antes de publicarlo. Tienes el control total de tu contenido.',
        question: '¿Puedo editar el contenido generado?',
      },
      {
        answer:
          'Genfeed permite publicar en varias plataformas, entre ellas YouTube, TikTok, Instagram, X (Twitter) y LinkedIn. Conecta tus cuentas en Genfeed, revisa las publicaciones y prográmalas en los canales compatibles. YouTube está disponible solo en la aplicación de Genfeed.',
        question: '¿En qué plataformas puedo publicar?',
      },
    ],
  },
  features: {
    name: 'Funciones y acceso',
    questions: [
      {
        answer: `${t.payg} incluye una organización personal, kits de marca ilimitados, canales conectados ilimitados, modelos premium con enrutamiento automático y publicación en varias plataformas, sin cuota mensual. ${t.scale} añade ${t.scaleCredits} al mes a mejor precio y límites de API más altos.`,
        question: `¿Qué incluye el plan ${t.payg}?`,
      },
      {
        answer: `${t.scale} añade plazas ilimitadas, una reserva compartida de ${t.scaleCredits}, espacios de colaboración, cuentas con varias organizaciones, marcas ilimitadas, roles, aprobaciones compartidas, facturación gestionada, soporte prioritario y analítica avanzada.`,
        question: `¿Qué funciones adicionales trae ${t.scale}?`,
      },
      {
        answer: `${t.enterprise} incluye condiciones de producción a medida, organizaciones y kits de marca ilimitados, acceso completo a la API con límites personalizados, soporte dedicado por Slack y un gestor de cuenta.`,
        question: `¿Qué incluye ${t.enterprise}?`,
      },
      {
        answer: `El acceso a la API está incluido en todos los planes: ${t.payg} permite ${t.apiRateLimit} solicitudes por minuto. ${t.pro}, ${t.scale} y ${t.enterprise} tienen límites más altos. Contacta con ventas para las condiciones de la API en producción.`,
        question: '¿Tienen una API?',
      },
    ],
  },
  general: {
    name: 'General',
    questions: [
      {
        answer:
          'Genfeed es el estudio de contenido que manejas desde tu propio agente. Vídeo, imágenes, publicaciones, artículos, boletines y voz, hechos con tu marca, publicados y medidos.',
        question: '¿Qué es Genfeed?',
      },
      {
        answer:
          'No. Genfeed crea y gestiona todo lo que publicas: vídeo corto, imágenes, anuncios, publicaciones e hilos, artículos, boletines, vídeo con presentador y voz. También cubre lo que ocurre antes y después del archivo: tendencias, programación, publicación y analítica.',
        question: '¿Genfeed es solo para vídeo?',
      },
      {
        answer: `Genfeed tiene guías de configuración MCP para ${t.agentNames}. Cada agente tiene su propia página de configuración en este sitio, y el panel muestra lo que hizo tu agente.`,
        question: '¿Con qué agentes funciona Genfeed?',
      },
      {
        answer:
          'Sí. Cualquier agente conectado por MCP, Claude incluido, puede generar imágenes, vídeo y audio con el contexto de tu marca.',
        question: '¿Puede mi agente crear imágenes y vídeo?',
      },
      {
        answer:
          'Genfeed está pensado para creadores, agencias, marketers y fundadores que crean y publican contenido en varios canales y quieren ver los resultados en un solo lugar.',
        question: '¿Para quién es Genfeed?',
      },
      {
        answer: `Conecta el agente que ya usas, o regístrate en el panel, y configura tu marca gratis. Generar y publicar empieza con tu primer pago: ${t.starterPrice} por el paquete inicial, o un plan. ${t.creator} (${t.creatorPrice}/mes) y ${t.pro} (${t.proPrice}/mes, ${t.proCredits} incluidos) sirven para una persona. ${t.team} (${t.teamPrice}/mes) añade ${t.teamSeats} plazas, y ${t.scale} (${t.scalePrice}/mes, ${t.scaleCredits} incluidos) es para gestionar contenido de muchos clientes.`,
        question: '¿Cómo empiezo?',
      },
    ],
  },
  pricing: {
    name: 'Precios',
    questions: [
      {
        answer: `Los créditos compran resultados: 1 crédito equivale a un céntimo en la tarifa del plan ${t.payg}. Configurar tu marca es gratis, y generar y publicar empieza con tu primer pago. Las suscripciones incluyen créditos mensuales y límites de API más altos. Los créditos de ${t.scale} son un ${t.creditAdvantage} más baratos, y las plazas compartidas empiezan en ${t.team}.`,
        question: '¿Cómo funcionan los precios?',
      },
      {
        answer: `${t.payg}: sin suscripción, paquetes de créditos desde ${t.paygMinPurchase}. ${t.creator}: ${t.creatorPrice}/mes con ${t.creatorCredits} al mes. ${t.pro}: ${t.proPrice}/mes con todas las apps y ${t.proCredits}. ${t.team}: ${t.teamPrice}/mes con ${t.teamSeats} plazas y ${t.teamCredits}. ${t.scale}: ${t.scalePrice}/mes con plazas ilimitadas y una reserva compartida de ${t.scaleCredits}. ${t.enterprise}: a medida.`,
        question: '¿Qué planes hay?',
      },
      {
        answer: `Sí. El acceso a la API está incluido en todos los planes, al mismo precio en créditos. Genera desde tu agente, en la app o con código, usando el mismo saldo de créditos. ${t.payg} permite ${t.apiRateLimit} solicitudes por minuto, ${t.pro} y ${t.scale} tienen límites más altos, y ${t.enterprise} límites a medida.`,
        question: '¿Hay una API?',
      },
      {
        answer: `No en Genfeed Cloud. Configurar tu marca es gratis, y generar y publicar empieza con tu primer pago: el paquete inicial de ${t.starterPrice}, créditos ${t.payg} desde ${t.paygMinPurchase} sin cuota mensual, o un plan. La vía gratuita es autoalojar el núcleo de código abierto.`,
        question: '¿Hay una opción gratuita?',
      },
      {
        answer: `${t.imageCredits ? `Una imagen FLUX.3 cuesta ${t.imageCredits.isRange ? 'de ' : ''}${t.imageCredits.text} créditos en 1K a 2K. El precio de vídeo` : 'El precio de imagen, vídeo'}, avatar, voz y artículos depende del modelo y la longitud: el precio del proveedor más un ${t.generationMarkup === null ? 'margen fijo' : `${t.generationMarkup} %`}. Cada trabajo muestra su precio antes de ejecutarse, y puedes recargar cualquier importe desde ${t.paygMinPurchase}.`,
        question: '¿Cuánto cuestan los resultados?',
      },
      {
        answer: `Las marcas y los canales conectados son ilimitados. ${t.payg} incluye una organización; ${t.scale} y ${t.enterprise} añaden flujos de trabajo con varias organizaciones, plazas, aprobaciones compartidas y límites de API más altos.`,
        question: '¿Cuántas marcas y canales puedo conectar?',
      },
      {
        answer: `${t.scale} es para agencias y equipos que necesitan espacios de trabajo compartidos, límites entre organizaciones, sistemas de marca, aprobaciones, una reserva de créditos compartida, facturación gestionada y soporte prioritario.`,
        question: `¿Cuándo necesito ${t.scale}?`,
      },
    ],
  },
  technical: {
    name: 'Técnico',
    questions: [
      {
        answer:
          'Vídeos: MP4, MOV. Imágenes: PNG, JPG, WebP. Voz: MP3, WAV. Artículos: Markdown, HTML, texto plano. Todas las exportaciones están optimizadas para redes sociales.',
        question: '¿Qué formatos de archivo admiten?',
      },
      {
        answer:
          'Tu espacio de trabajo controla el acceso a tu contenido. La generación en la nube envía al proveedor del modelo elegido los datos necesarios para el trabajo. Los derechos sobre el contenido y el tratamiento de datos dependen del proveedor y de tu despliegue; consulta nuestra Política de privacidad y los Términos para ver los detalles.',
        question: '¿Mi contenido está seguro?',
      },
      {
        answer:
          'Sí, puedes eliminar tu cuenta y todos los datos asociados en cualquier momento. Ten en cuenta que los créditos sin usar no son reembolsables al eliminar la cuenta.',
        question: '¿Puedo eliminar mi cuenta y mis datos?',
      },
      {
        answer: `Sí. ${t.scale} incluye soporte prioritario. ${t.enterprise} incluye un canal de Slack dedicado y un gestor de cuenta.`,
        question: '¿Ofrecen atención al cliente?',
      },
    ],
  },
});
