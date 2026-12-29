import type { AgentClientsCopy } from './agent-clients-types';

const CLAUDE_CONNECTOR =
  'En Claude, abre Personalizar → Conectores → + Añadir → Añadir conector personalizado. Ponle el nombre Genfeed, pega la URL de abajo y aprueba el inicio de sesión en el navegador. Si Añadir no está disponible, pregunta a quien administra tu espacio de trabajo.';

export const AGENT_CLIENTS_COPY_ES: AgentClientsCopy = {
  clients: {
    chatgpt: {
      about:
        'ChatGPT es el asistente de IA de OpenAI. Puede conectar servidores MCP remotos, así que las herramientas de Genfeed funcionan desde una conversación de ChatGPT.',
      description:
        'Lleva Genfeed a ChatGPT. Conecta el contexto de tu marca, genera imágenes y vídeo y convierte una conversación en contenido listo para revisar.',
      extraFaq: [
        {
          answer:
            'ChatGPT se conecta mediante una app MCP personalizada. Sigue la configuración de ChatGPT de esta página; la disponibilidad depende de los permisos de tu cuenta y de tu espacio de trabajo.',
          question: '¿Hay un comando de instalación para ChatGPT?',
        },
      ],
    },
    claude: {
      about:
        'Claude es el asistente de IA de Anthropic en la web, el escritorio y el móvil. Puede añadir un servidor MCP remoto como conector personalizado, así que las herramientas de Genfeed funcionan en un chat normal de Claude.',
      description:
        'Redacta, genera, programa y mide contenido en Claude con tus marcas de Genfeed. Conéctate mediante un conector MCP remoto y revisa los borradores antes de publicarlos.',
      extraFaq: [
        {
          answer:
            'No. Claude usa la configuración MCP remota genérica de esta página. Claude Code es el cliente con un comando de instalación propio.',
          question: '¿Claude tiene su propio comando de instalación?',
        },
      ],
    },
    'claude-code': {
      about:
        'Claude Code es la herramienta de programación con agentes de Anthropic para la terminal y el IDE. Añade un servidor MCP remoto con un solo comando, así que la sesión que entrega código también puede redactar publicaciones, programar recursos existentes y leer analíticas.',
      description:
        'Gestiona marcas, borradores, medios, programación y analíticas en Claude Code. Añade el servidor MCP remoto con un solo comando e inicia sesión desde el navegador.',
      extraFaq: [
        {
          answer:
            'Ejecuta el comando de verificación tras iniciar sesión en el navegador y pídele a Claude Code que liste tus marcas. No pegues nunca una clave en el chat.',
          question: '¿Cómo sé que Claude Code está conectado?',
        },
      ],
    },
    'claude-cowork': {
      about:
        'Claude Cowork es el agente de escritorio de Anthropic para el trabajo del conocimiento fuera de la terminal. Usa los mismos conectores MCP remotos que Claude, así que Genfeed se conecta con la URL compartida.',
      description:
        'Planifica campañas, genera recursos y prográmalos con Claude Cowork y Genfeed. Conecta el servidor MCP remoto y revisa cada borrador antes.',
      extraFaq: [
        {
          answer:
            'No. Cowork usa la misma URL que cualquier otro cliente: https://mcp.genfeed.ai/mcp.',
          question: '¿Cowork usa un punto de acceso distinto?',
        },
      ],
    },
    codex: {
      about:
        'Codex es el agente de programación de OpenAI para la terminal y el IDE. Lee los servidores MCP de ~/.codex/config.toml y los añade con codex mcp add.',
      description:
        'Dale a Codex un kit de herramientas creativas. Instala Genfeed para trabajar con tus marcas, generar recursos de campaña y gestionar contenido desde el mismo espacio de trabajo.',
      extraFaq: [
        {
          answer:
            'Sí. El bloque de configuración de esta página es el TOML que el asistente de conexión genera para Codex, junto al comando de instalación.',
          question: '¿De dónde sale la configuración de Codex?',
        },
      ],
    },
    cursor: {
      about:
        'Cursor es un editor de código con IA. Su agente carga servidores MCP remotos, así que las herramientas de Genfeed quedan junto a tu código.',
      description:
        'Lleva las herramientas creativas de Genfeed a Cursor. Añade el conector para acceder al contexto de marca, generar medios y preparar contenido de lanzamiento en tu editor.',
      extraFaq: [
        {
          answer:
            'Usa Añadir a Cursor para abrir la instalación nativa del conector y completa después OAuth en el navegador. También puedes añadir el servidor a mano en los ajustes MCP de Cursor.',
          question: '¿Cursor tiene una CLI aparte?',
        },
      ],
    },
    gemini: {
      about:
        'Gemini CLI es el agente de terminal de Google. Su extensión de Genfeed añade el manual de uso y el conector MCP alojado; estas instrucciones no conectan la app web de Gemini.',
      description:
        'Amplía Gemini CLI con Genfeed. Instala la extensión para llevar el contexto de marca, la generación de medios y los flujos de contenido a tu terminal.',
      extraFaq: [
        {
          answer:
            'Instala la extensión de Genfeed en Gemini CLI con el comando de esta página. Incluye el manual de uso y se conecta al mismo servidor MCP alojado.',
          question: '¿Puede Gemini usar el mismo servidor que Claude?',
        },
      ],
    },
    grok: {
      about:
        'Grok es el asistente de IA de xAI. Admite servidores MCP remotos, así que las herramientas de Genfeed pueden funcionar desde una conversación de Grok.',
      description:
        'Conecta Grok a tu espacio de trabajo de Genfeed. Explora tus marcas, genera medios y desarrolla campañas desde una sola conversación.',
      extraFaq: [
        {
          answer:
            'No. Grok es el asistente de chat. Grok Bot es el compañero siempre activo, con su propio ordenador en la nube y su propia página en https://genfeed.ai/grok-bot. Ambos usan la misma URL MCP.',
          question: '¿Grok es lo mismo que Grok Bot?',
        },
      ],
    },
    'grok-bot': {
      about:
        'Grok Bot es el compañero de IA siempre activo de xAI y Cursor. Cada Bot funciona en su propio ordenador en la nube y usa plugins y servidores MCP remotos, así que las rutinas siguen funcionando aunque estés desconectado.',
      description:
        'Dale a Grok Bot un espacio creativo conectado. Usa el contexto de marca y las herramientas de medios de Genfeed en las rutinas que ya ejecutas.',
      extraFaq: [
        {
          answer:
            'Sí. Pide al Bot que convierta una petición en una rutina. Cada ejecución redacta en Genfeed y deja las publicaciones pendientes de tu revisión, y tú decides qué se publica cuando vuelvas.',
          question: '¿Puede Grok Bot publicar con una programación?',
        },
        {
          answer:
            'No. Grok es el asistente de chat de xAI (https://genfeed.ai/grok). Grok Bot es el compañero siempre activo que ejecuta rutinas en su propio ordenador en la nube.',
          question: '¿Grok Bot es lo mismo que Grok?',
        },
      ],
    },
    hermes: {
      about:
        'Hermes es el agente de código abierto de Nous Research. Se conecta a servidores MCP remotos mediante Hermes Desktop o el config.yaml del cliente de terminal.',
      description:
        'Conecta Hermes a Genfeed con OAuth en el navegador. Lleva el contexto de tu marca, tus borradores y tus herramientas de publicación a tu agente.',
      extraFaq: [
        {
          answer:
            'Añade Genfeed en mcp_servers dentro de ~/.hermes/config.yaml con la URL alojada y auth: oauth. Ejecuta hermes mcp login genfeed desde una terminal nueva y reinicia Hermes o usa /reload-mcp.',
          question: '¿Cómo me conecto desde el cliente de terminal de Hermes?',
        },
      ],
    },
    muse: {
      about:
        'Meta Muse es el agente de IA personal de Meta. Completa tareas mediante conectores y puede crear un conector personalizado a partir de la URL de un servidor MCP remoto que le des en el chat. Es distinto de Meta AI, el asistente dentro de Facebook, Instagram y Messenger.',
      description:
        'Lleva Genfeed a Meta Muse. Conéctalo una vez para trabajar con tus marcas, generar recursos creativos y preparar campañas desde una conversación.',
      extraFaq: [
        {
          answer:
            'Todavía no. Genfeed se conecta como conector personalizado de Muse. Pega el prompt de esta página en un chat de Muse y aprueba el enlace de inicio de sesión que te devuelve.',
          question: '¿Está Genfeed en el directorio de conectores de Muse?',
        },
        {
          answer:
            'No. Meta AI es el asistente dentro de Facebook, Instagram y Messenger. Meta Muse es el agente aparte que actúa mediante conectores.',
          question: '¿Meta Muse es lo mismo que Meta AI?',
        },
      ],
    },
    openclaw: {
      about:
        'OpenClaw es un agente de IA personal de código abierto que ejecutas tú mismo. Carga servidores MCP remotos, así que las herramientas de Genfeed están disponibles allí donde OpenClaw ya escucha.',
      description:
        'Conecta tu agente OpenClaw a Genfeed. Añade el manual de uso y las herramientas creativas para medios, contenido y flujos repetibles fieles a tu marca.',
      extraFaq: [
        {
          answer:
            'No. OpenClaw usa la configuración MCP remota genérica y la misma URL de conexión que cualquier otro cliente.',
          question: '¿OpenClaw se configura de otra forma?',
        },
      ],
    },
  },
  commands: {
    authorizeHermes: 'Autorizar Hermes',
    configuration: 'Configuración',
    connectUrl: 'URL de conexión',
    copy: 'Copiar',
    copyLabel: (label) => `Copiar ${label}`,
    environment: 'Entorno',
    installCommand: 'Comando de instalación',
    verify: 'Verificar',
  },
  content: {
    breadcrumb: 'Agente de Genfeed',
    ctaDescription:
      'Lleva el contexto de tu marca y tus herramientas creativas al lugar donde ya trabajas.',
    ctaTitle: (name) => `Usa Genfeed desde ${name}.`,
    faqTitle: (name) => `${name} y Genfeed: preguntas frecuentes`,
    heroDetails: (method) =>
      `${method} · Inicio de sesión en el navegador · Tu espacio de trabajo de Genfeed`,
    howTo: (name) => `Cómo conectar ${name} a Genfeed`,
    lead: (name) => `Conectado a Genfeed, ${name} puede:`,
    metaTitle: (title) => `${title}: conexión mediante MCP`,
    othersDescription: 'Conecta tu agente a tu espacio de trabajo de Genfeed.',
    othersTitle: 'Usa Genfeed con otros agentes de IA',
    platformsDescription: (name) =>
      `${name} redacta y programa para los canales que conectes en Genfeed, y publica con tu visto bueno. YouTube está disponible solo en la aplicación de Genfeed.`,
    platformsTitle: (name) => `¿En qué plataformas puede publicar ${name}?`,
    signUp: 'Empieza a crear',
    title: (name) => `Genfeed para ${name}`,
    viewPricing: 'Ver tarifas',
    workspaceTitle: (name) => `Tu espacio creativo, dentro de ${name}`,
  },
  examples: {
    eyebrow: '02 / De un brief a algo real',
    figures: [
      {
        alt: 'Campaña de producto generada con vidrio ámbar en un estudio de terracota bañado de sol',
        asset: 'campaign',
        prompt:
          'Genera imágenes de producto a partir de las directrices de mi marca y prepara tres líneas creativas para revisar.',
        title: 'Una campaña con tu identidad visual',
      },
      {
        alt: 'Retrato editorial generado de una directora creativa en un estudio azul',
        asset: 'creator',
        prompt:
          'Convierte mi brief de lanzamiento en un concepto de vídeo vertical, con guion e imágenes a juego.',
        title: 'Una historia pensada para la pantalla',
      },
    ],
    illustrative: 'Ejemplo de contenido generado',
    intro:
      'El contexto de tu marca, tus herramientas creativas y tu biblioteca de contenido viajan contigo. Estos ejemplos muestran el tipo de trabajo que puedes pedir.',
    titleAfter: 'Crea con Genfeed.',
    titleBefore: (name) => `Planifica en ${name}.`,
  },
  installations: {
    chatgpt: {
      destinationLabel: 'Abrir ChatGPT',
      instruction:
        'En ChatGPT en la web, abre Ajustes → Apps y activa el modo desarrollador donde tu cuenta o espacio de trabajo lo permita. Elige Crear, ponle a la app el nombre Genfeed, pega la URL del conector de abajo y selecciona OAuth. El acceso MCP completo de lectura y escritura exige Business o Enterprise/Edu y el permiso del espacio de trabajo; Pro admite lectura. Si Crear no está disponible, pregunta a la administración de tu espacio de trabajo. Genfeed todavía no figura en el directorio público.',
      label: 'Conectar con ChatGPT',
      method: 'App personalizada de ChatGPT',
    },
    claude: {
      destinationLabel: 'Abrir Personalizar en Claude',
      instruction: CLAUDE_CONNECTOR,
      label: 'Añadir a Claude',
      method: 'Conector de Claude',
    },
    'claude-code': {
      instruction:
        'Ejecuta `claude mcp add --transport http genfeed --scope user https://mcp.genfeed.ai/mcp` en tu terminal, abre después /mcp en Claude Code, selecciona Genfeed y completa el inicio de sesión en el navegador. La URL del conector de abajo es la misma dirección.',
      label: 'Añadir a Claude Code',
      method: 'Servidor MCP de Claude Code',
    },
    'claude-cowork': {
      destinationLabel: 'Abrir Personalizar en Claude',
      instruction: `${CLAUDE_CONNECTOR} Después activa Genfeed en tu tarea de Cowork.`,
      label: 'Añadir a Cowork',
      method: 'Conector de Cowork',
    },
    codex: {
      instruction:
        'Ejecuta este comando para registrar el origen del plugin de Genfeed. Actualiza o reinicia Codex, abre Plugins, selecciona el origen Genfeed e instala Genfeed. El registro por sí solo no instala el plugin. Completa OAuth cuando te lo pida.',
      label: 'Instalar en Codex',
      method: 'Plugin de Codex',
    },
    cursor: {
      destinationLabel: 'Añadir Genfeed a Cursor',
      instruction:
        'Abre el enlace de instalación, confirma el servidor MCP de Genfeed en Cursor e inicia sesión con OAuth de Genfeed. Esto instala el conector; el manual de uso está disponible aparte en el repositorio del agente.',
      label: 'Añadir a Cursor',
      method: 'Instalación nativa de Cursor',
    },
    gemini: {
      instruction:
        'Ejecuta este comando en Gemini CLI para instalar la extensión de Genfeed, con su manual de uso y su conector MCP. Completa la autenticación en el cliente. Esta configuración es para Gemini CLI, no para la app web de Gemini.',
      label: 'Instalar en Gemini CLI',
      method: 'Extensión de Gemini CLI',
    },
    grok: {
      destinationLabel: 'Abrir los conectores de Grok',
      instruction:
        'Abre los conectores de Grok, elige Nuevo conector → Personalizado, pega la URL MCP de Genfeed y completa OAuth.',
      label: 'Añadir a Grok',
      method: 'Conector de Grok',
    },
    'grok-bot': {
      instruction:
        'Pega el prompt de conexión de abajo en tu chat de Grok Bot y aprueba después en tu navegador el enlace de inicio de sesión de Genfeed.',
      label: 'Conectar Grok Bot',
      method: 'Conexión desde el chat',
    },
    hermes: {
      destinationLabel: 'Añadir Genfeed a Hermes',
      instruction:
        'Abre el enlace de instalación en Hermes Desktop, confirma el servidor MCP de Genfeed y aprueba el inicio de sesión en el navegador. Para el cliente de terminal, sigue las instrucciones de configuración por CLI.',
      label: 'Añadir a Hermes',
      method: 'Conector MCP de Hermes',
    },
    muse: {
      instruction:
        'Pega el prompt de conexión de abajo en Meta Muse y aprueba después en tu navegador el enlace de inicio de sesión de Genfeed.',
      label: 'Conectar Meta Muse',
      method: 'Conexión desde el chat',
    },
    openclaw: {
      instruction:
        'Instala el manual de uso de Genfeed con este comando y configura después el conector MCP alojado en tu entorno de OpenClaw con la URL de abajo. Instalar el manual por sí solo no conecta ni autentica Genfeed.',
      label: 'Configurar OpenClaw',
      method: 'Manual de uso + conector',
    },
  },
  setup: {
    cliSetup: 'Configuración por CLI',
    connectorUrl: 'URL del conector de Genfeed',
    headingAfter: 'Ahora conectadas.',
    headingBefore: 'Tus herramientas.',
    hermesAuthorization:
      'Combina esta entrada en ~/.hermes/config.yaml sin reemplazar otros servidores. Ejecuta el comando de inicio de sesión desde una terminal nueva y aprueba el acceso en el navegador; después reinicia Hermes o ejecuta /reload-mcp.',
    manualConfiguration: 'Avanzado: configuración MCP manual',
    manualKeyHeading: 'Avanzado: clave de API con alcance limitado',
    manualKeyInstruction:
      'Configura tu cliente con la clave de alcance limitado y verifica después la conexión.',
    pasteInto: (name) => `Pega en ${name}`,
    setupPromptIntro: (name) =>
      `Las skills añaden el manual de uso de Genfeed. Para conectar también tu cuenta, pega el prompt de configuración en ${name} con acceso a la shell local.`,
    setupPromptLabel: 'Prompt de configuración',
    signInNote: (name) =>
      `Inicia sesión en Genfeed en tu navegador. Pídele después a ${name} que muestre tus marcas para comprobar la conexión.`,
    skillsOnlyCopy:
      'Los plugins empaquetados de Genfeed ya incluyen el manual de uso. Usa esta alternativa solo con skills cuando te conectes por MCP sin plugin de Genfeed.',
    skillsOnlyLabel: 'Alternativa solo con skills',
  },
  shared: {
    capabilities: [
      'Redactar publicaciones y dejarlas en revisión antes de que se publique nada.',
      'Generar imágenes y vídeo desde el mismo contexto de marca.',
      'Programar y publicar en los canales ya conectados en Genfeed.',
      'Leer el rendimiento y ejecutar los flujos que la cuenta tiene permitidos.',
    ],
    examplePrompts: [
      'Redacta tres publicaciones de LinkedIn a partir de mi último artículo del blog y déjalas en revisión.',
      'Genera un vídeo de producto vertical para TikTok y prográmalo para el viernes a las 9.',
      'Muestra las publicaciones con mejor rendimiento de la semana pasada en mis canales conectados.',
      'Convierte la transcripción de este pódcast en un hilo de X y un guion de TikTok.',
    ],
    faq: {
      apiKey: (name) =>
        `¿Necesito una clave de API para usar Genfeed con ${name}?`,
      apiKeyAnswerDefault:
        'No. OAuth en el navegador es lo predeterminado. Una clave de API de alcance limitado es la opción avanzada para clientes sin OAuth y se queda en la variable de entorno GENFEED_API_KEY.',
      apiKeyAnswerOauth:
        'No. Apruebas OAuth en tu navegador. No pegues nunca una clave de API ni una contraseña en el chat.',
      connect: (name) => `¿Cómo conecto ${name} a Genfeed?`,
      paid: '¿Tengo que pagar para empezar?',
      paidAnswer:
        'Puedes crear una cuenta y configurar tu marca sin coste. Generar y publicar empieza con tu primer pago: 5 $ por 10 $ en créditos, o una tarifa mensual; consulta https://genfeed.ai/es/pricing.',
      publish: (name) => `¿Puede ${name} publicar sin mi aprobación?`,
      publishAnswer: (name) =>
        `Por defecto, los borradores esperan tu revisión en Genfeed. Para programar o publicar, ${name} tiene que confirmarlo antes contigo en el chat. Genfeed no puede comprobar que lo haya hecho, salvo en los boletines, que siempre necesitan tu aprobación en Genfeed. Para exigirlo en todos los canales, activa en la marca que una persona apruebe cada publicación, o conéctate con una clave de API que solo permita borradores.`,
      source: '¿Dónde está el código fuente y la guía de configuración?',
      sourceAnswer: (repository, docs) =>
        `El repositorio del agente es ${repository}. La conexión, OAuth, las claves de API y los alcances están documentados en ${docs}.`,
      url: '¿Qué URL conecto?',
      urlAnswer: (url) => `Conecta este cliente a: ${url}.`,
      what: (name) => `¿Qué es ${name}?`,
    },
  },
  visual: {
    alt: 'El agente de Genfeed trabajando junto a su resultado.',
    brandContext: 'Contexto de marca',
    creativeTools: 'Herramientas creativas',
    preview: 'Vista previa de la integración',
    workspace: 'Tu espacio de trabajo',
  },
};
