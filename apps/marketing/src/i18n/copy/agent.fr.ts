import type { AgentCopy } from './agent-types';

export const AGENT_COPY_FR: AgentCopy = {
  capabilities: {
    heading: 'Ce que votre agent peut faire avec Genfeed',
    items: [
      'Générer images et vidéo',
      'Rédiger et modifier des posts',
      'Programmer et publier',
      'Lire les données de performance',
      'Lancer des workflows',
      'Gérer marques et clés',
    ],
    note: 'Ce qu’un agent peut faire dépend de son client et de l’offre de votre compte Genfeed.',
  },
  cli: {
    heading: 'Installer la CLI',
    steps: [
      {
        label: 'Installer',
        sublabel:
          'Node.js 18+. npm install -g @genfeedai/cli fonctionne aussi.',
      },
      {
        label: 'S’authentifier',
        sublabel:
          'Ouvre un flux PKCE dans le navigateur. Utilisez genfeed login --key gf_live_... pour la CI et les machines sans écran.',
      },
      {
        label: 'Lancer l’agent',
        sublabel:
          'Le shell interactif de l’agent. genfeed chat send "..." exécute un tour puis s’arrête.',
      },
    ],
    subheading:
      'Trois commandes pour passer d’un terminal vide à un agent en marche.',
  },
  connect: {
    after: '.',
    before:
      'Donnez à l’agent que vous utilisez déjà l’accès aux outils de Genfeed, ou lancez l’agent de Genfeed dans votre terminal. Connectez-vous directement depuis cette page, puis connectez-vous ou créez votre compte Genfeed quand votre agent demande l’autorisation. Si vous appelez Genfeed depuis votre propre code, commencez par le',
    between: 'ou lisez',
    developerHub: 'hub développeurs',
    docs: 'la documentation',
    heading: 'Trois façons de se connecter',
  },
  cta: {
    body: 'Créez un compte et connectez l’agent que vous avez déjà. La génération utilise vos crédits Genfeed ; vous relisez les résultats avant de publier.',
    browseSkills: 'Parcourir le catalogue de skills',
    heading: 'Connecter un agent',
  },
  hero: {
    description:
      'Ajoutez Genfeed à l’agent que vous utilisez déjà. Briefez-le et rédigez avec le contexte de votre marque, générez images, vidéo et audio, puis relisez, publiez et suivez dans le tableau de bord.',
    poster: {
      detail:
        'Supervisé par défaut. Activez la publication automatique quand vous lui faites confiance, canal par canal.',
      eyebrow: 'Votre agent, avec Genfeed',
      footer: 'Publie sur les canaux pris en charge par votre agent',
      items: [
        {
          label: 'Vous dites',
          value: '« Fais-moi un diaporama TikTok sur ce produit. »',
        },
        {
          label: 'Il crée',
          value:
            'Six slides, accroche d’abord, légende et appel à l’action rédigés.',
        },
        {
          label: 'Il vérifie',
          value: 'Votre marque, votre voix, le bon format pour chaque canal.',
        },
        {
          label: 'Il publie',
          value:
            'Avec votre accord, ou seul une fois la publication automatique activée.',
        },
      ],
      subtitle: 'Dites ce que vous voulez en une phrase',
      title: 'Il crée le contenu et le met en ligne',
    },
    title: 'Utilisez Genfeed depuis votre agent',
  },
  meta: {
    description:
      'Genfeed, votre agent IA pour les réseaux sociaux : ajoutez-le à Claude, ChatGPT, Codex ou Cursor via MCP, briefez-le, puis publiez et suivez.',
    title: 'Agent marketing IA : MCP, CLI et skills Genfeed',
  },
  prompts: {
    heading: 'Ce qu’on lui demande',
    subheading:
      'Six briefs pour votre agent, et ce qui arrive dans votre espace.',
  },
  skills: {
    after:
      'qui décrivent une discipline de contenu reproductible. Ils fonctionnent dans tout agent qui suit la convention, avec ou sans compte Genfeed.',
    before:
      'Genfeed publie un catalogue ouvert de skills produit : des packages portables',
    heading: 'Apprenez le métier à votre agent',
  },
  surfaces: [
    {
      description:
        'Pointez Claude, ChatGPT, Codex, Cursor, Meta Muse, Grok Bot ou tout client Streamable HTTP vers le serveur MCP hébergé. Approuvez OAuth une fois ; votre agent reçoit les outils Genfeed et les données de votre espace.',
      title: 'Serveur MCP',
    },
    {
      description:
        'Installez @genfeedai/cli et lancez le shell de l’agent Genfeed dans votre terminal. Générez, programmez, publiez et lisez les statistiques sans quitter le clavier.',
      title: 'CLI Genfeed',
    },
    {
      description:
        'Installez le catalogue de skills produit dans l’agent que vous utilisez déjà. Les skills portent la discipline de contenu ; aucun compte Genfeed n’est nécessaire pour les lire.',
      title: 'Skills pour agents',
    },
  ],
};
