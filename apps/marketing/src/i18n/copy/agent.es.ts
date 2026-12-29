import type { AgentCopy } from './agent-types';

export const AGENT_COPY_ES: AgentCopy = {
  capabilities: {
    heading: 'Lo que tu agente puede hacer con Genfeed',
    items: [
      'Generar imágenes y vídeo',
      'Redactar y editar publicaciones',
      'Programar y publicar',
      'Leer datos de rendimiento',
      'Ejecutar workflows',
      'Gestionar marcas y claves',
    ],
    note: 'Lo que puede hacer un agente depende de su cliente y del plan de tu cuenta de Genfeed.',
  },
  cli: {
    heading: 'Instala la CLI',
    steps: [
      {
        label: 'Instalar',
        sublabel:
          'Node.js 18+. npm install -g @genfeedai/cli también funciona.',
      },
      {
        label: 'Autenticarse',
        sublabel:
          'Abre un flujo PKCE en el navegador. Usa genfeed login --key gf_live_... para CI y máquinas sin pantalla.',
      },
      {
        label: 'Ejecutar el agente',
        sublabel:
          'El shell interactivo del agente. genfeed chat send "..." ejecuta un turno y termina.',
      },
    ],
    subheading: 'Tres comandos de un terminal vacío a un agente en marcha.',
  },
  connect: {
    after: '.',
    before:
      'Da al agente que ya usas acceso a las herramientas de Genfeed, o ejecuta el agente propio de Genfeed en tu terminal. Conéctate directamente desde esta página y luego inicia sesión o crea tu cuenta de Genfeed cuando tu agente pida autorización. Si llamas a Genfeed desde tu propio código, empieza por el',
    between: 'o lee',
    developerHub: 'hub para desarrolladores',
    docs: 'la documentación',
    heading: 'Tres formas de conectar',
  },
  cta: {
    body: 'Crea una cuenta y conecta el agente que ya tienes. La generación usa tus créditos de Genfeed; revisas los resultados antes de publicar.',
    browseSkills: 'Explorar el catálogo de skills',
    heading: 'Conectar un agente',
  },
  hero: {
    description:
      'Añade Genfeed al agente que ya usas. Encárgale el trabajo y redacta con el contexto de tu marca, genera imágenes, vídeo y audio, y luego revisa, publica y mide en el panel.',
    poster: {
      detail:
        'Supervisado por defecto. Activa la publicación automática cuando confíes en él, canal por canal.',
      eyebrow: 'Tu agente, con Genfeed',
      footer: 'Publica en los canales que admite tu agente',
      items: [
        {
          label: 'Tú dices',
          value: '«Hazme una presentación de TikTok sobre este producto.»',
        },
        {
          label: 'Él crea',
          value:
            'Seis diapositivas, gancho primero, texto y llamada a la acción escritos.',
        },
        {
          label: 'Él comprueba',
          value: 'Tu marca, tu voz, la proporción correcta para cada canal.',
        },
        {
          label: 'Él publica',
          value:
            'Con tu aprobación, o por su cuenta cuando actives la publicación automática.',
        },
      ],
      subtitle: 'Di lo que quieres en una frase',
      title: 'Crea el contenido y lo publica',
    },
    title: 'Usa Genfeed desde tu agente',
  },
  meta: {
    description:
      'Genfeed como tu agente de IA para redes sociales: añádelo a Claude, ChatGPT, Codex o Cursor por MCP, encárgale el trabajo, revisa, publica y mide.',
    title: 'Agente de marketing con IA: MCP, CLI y skills de Genfeed',
  },
  prompts: {
    heading: 'Lo que le piden',
    subheading:
      'Seis encargos para tu agente y lo que llega a tu espacio de trabajo.',
  },
  skills: {
    after:
      'que recogen una disciplina de contenido repetible. Funcionan en cualquier agente que lea la convención, con o sin cuenta de Genfeed.',
    before:
      'Genfeed publica un catálogo abierto de skills de producto: paquetes portátiles',
    heading: 'Enseña el oficio a tu agente',
  },
  surfaces: [
    {
      description:
        'Apunta Claude, ChatGPT, Codex, Cursor, Meta Muse, Grok Bot o cualquier cliente Streamable HTTP al servidor MCP alojado. Aprueba OAuth una vez; tu agente recibe las herramientas de Genfeed y los datos de tu espacio.',
      title: 'Servidor MCP',
    },
    {
      description:
        'Instala @genfeedai/cli y ejecuta el shell del agente de Genfeed en tu terminal. Genera, programa, publica y lee analíticas sin soltar el teclado.',
      title: 'CLI de Genfeed',
    },
    {
      description:
        'Instala el catálogo de skills de producto en el agente que ya usas. Las skills llevan la disciplina de contenido; no hace falta cuenta de Genfeed para leerlas.',
      title: 'Skills para agentes',
    },
  ],
};
