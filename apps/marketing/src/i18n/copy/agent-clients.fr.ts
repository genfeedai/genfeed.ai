import type { AgentClientsCopy } from './agent-clients-types';

const CLAUDE_CONNECTOR =
  'Dans Claude, ouvrez Personnaliser → Connecteurs → + Ajouter → Ajouter un connecteur personnalisé. Nommez-le Genfeed, collez l’URL ci-dessous et validez la connexion dans le navigateur. Si Ajouter n’est pas disponible, demandez au propriétaire de votre espace de travail.';

export const AGENT_CLIENTS_COPY_FR: AgentClientsCopy = {
  clients: {
    chatgpt: {
      about:
        'ChatGPT est l’assistant IA d’OpenAI. Il peut se connecter à des serveurs MCP distants : les outils Genfeed s’utilisent donc depuis une conversation ChatGPT.',
      description:
        'Intégrez Genfeed à ChatGPT. Connectez le contexte de votre marque, générez images et vidéo, et transformez une conversation en contenu prêt à relire.',
      extraFaq: [
        {
          answer:
            'ChatGPT se connecte par une application MCP personnalisée. Suivez la configuration ChatGPT de cette page ; la disponibilité dépend des autorisations de votre compte et de votre espace de travail.',
          question: 'Existe-t-il une commande d’installation pour ChatGPT ?',
        },
      ],
    },
    claude: {
      about:
        'Claude est l’assistant IA d’Anthropic sur le web, le bureau et mobile. Il peut ajouter un serveur MCP distant comme connecteur personnalisé : les outils Genfeed fonctionnent donc dans une conversation Claude ordinaire.',
      description:
        'Rédigez, générez, programmez et mesurez vos contenus dans Claude avec vos marques Genfeed. Connectez-vous par un connecteur MCP distant et relisez les brouillons avant leur publication.',
      extraFaq: [
        {
          answer:
            'Non. Claude utilise la configuration MCP distante générique de cette page. Claude Code est le client qui dispose d’une commande d’installation dédiée.',
          question: 'Claude a-t-il sa propre commande d’installation ?',
        },
      ],
    },
    'claude-code': {
      about:
        'Claude Code est l’outil de programmation agentique d’Anthropic pour le terminal et l’IDE. Il ajoute un serveur MCP distant en une commande : la session qui livre du code peut aussi rédiger des posts, programmer des ressources existantes et lire les statistiques.',
      description:
        'Gérez marques, brouillons, médias, programmation et statistiques dans Claude Code. Ajoutez le serveur MCP distant en une commande et connectez-vous depuis le navigateur.',
      extraFaq: [
        {
          answer:
            'Lancez la commande de vérification après la connexion dans le navigateur, puis demandez à Claude Code de lister vos marques. Ne collez jamais de clé dans le chat.',
          question: 'Comment savoir si Claude Code est connecté ?',
        },
      ],
    },
    'claude-cowork': {
      about:
        'Claude Cowork est l’agent de bureau d’Anthropic pour le travail de bureau hors du terminal. Il utilise les mêmes connecteurs MCP distants que Claude : Genfeed s’y connecte avec l’URL commune.',
      description:
        'Planifiez des campagnes, générez des ressources et programmez-les avec Claude Cowork et Genfeed. Connectez le serveur MCP distant et relisez chaque brouillon d’abord.',
      extraFaq: [
        {
          answer:
            'Non. Cowork utilise la même URL que tous les autres clients : https://mcp.genfeed.ai/mcp.',
          question: 'Cowork utilise-t-il un autre point d’accès ?',
        },
      ],
    },
    codex: {
      about:
        'Codex est l’agent de programmation d’OpenAI pour le terminal et l’IDE. Il lit les serveurs MCP dans ~/.codex/config.toml et les ajoute avec codex mcp add.',
      description:
        'Donnez une boîte à outils créative à Codex. Installez Genfeed pour travailler avec vos marques, générer des ressources de campagne et gérer vos contenus depuis le même espace de travail.',
      extraFaq: [
        {
          answer:
            'Oui. Le bloc de configuration de cette page est le TOML que l’assistant de connexion produit pour Codex, à côté de la commande d’installation.',
          question: 'D’où vient la configuration de Codex ?',
        },
      ],
    },
    cursor: {
      about:
        'Cursor est un éditeur de code IA. Son agent charge des serveurs MCP distants : les outils Genfeed se trouvent donc à côté de votre code.',
      description:
        'Intégrez les outils créatifs de Genfeed à Cursor. Ajoutez le connecteur pour accéder au contexte de marque, générer des médias et préparer vos contenus de lancement dans votre éditeur.',
      extraFaq: [
        {
          answer:
            'Utilisez Ajouter à Cursor pour ouvrir l’installation native du connecteur, puis terminez l’OAuth dans le navigateur. Vous pouvez aussi ajouter le serveur à la main dans les réglages MCP de Cursor.',
          question: 'Cursor a-t-il une CLI distincte ?',
        },
      ],
    },
    gemini: {
      about:
        'Gemini CLI est l’agent de terminal de Google. Son extension Genfeed ajoute le guide d’utilisation et le connecteur MCP hébergé ; ces instructions ne connectent pas l’application web Gemini.',
      description:
        'Étendez Gemini CLI avec Genfeed. Installez l’extension pour apporter contexte de marque, génération de médias et workflows de contenu dans votre terminal.',
      extraFaq: [
        {
          answer:
            'Installez l’extension Genfeed dans Gemini CLI avec la commande de cette page. Elle inclut le guide d’utilisation et se connecte au même serveur MCP hébergé.',
          question: 'Gemini peut-il utiliser le même serveur que Claude ?',
        },
      ],
    },
    grok: {
      about:
        'Grok est l’assistant IA de xAI. Il prend en charge les serveurs MCP distants : les outils Genfeed peuvent donc s’utiliser depuis une conversation Grok.',
      description:
        'Connectez Grok à votre espace de travail Genfeed. Explorez vos marques, générez des médias et développez des campagnes dans une seule conversation.',
      extraFaq: [
        {
          answer:
            'Non. Grok est l’assistant de chat. Grok Bot est le coéquipier toujours actif, doté de son propre ordinateur dans le cloud, avec sa propre page : https://genfeed.ai/grok-bot. Les deux utilisent la même URL MCP.',
          question: 'Grok et Grok Bot, est-ce la même chose ?',
        },
      ],
    },
    'grok-bot': {
      about:
        'Grok Bot est le coéquipier IA toujours actif de xAI et Cursor. Chaque Bot tourne sur son propre ordinateur dans le cloud et utilise des plugins et des serveurs MCP distants : vos routines continuent même quand vous êtes hors ligne.',
      description:
        'Donnez à Grok Bot un espace de travail créatif connecté. Utilisez le contexte de marque et les outils média de Genfeed dans les routines que vous faites déjà tourner.',
      extraFaq: [
        {
          answer:
            'Oui. Demandez au Bot de transformer une demande en routine. Chaque exécution rédige dans Genfeed et garde les posts en attente de votre relecture ; vous décidez à votre retour de ce qui est publié.',
          question: 'Grok Bot peut-il publier selon un calendrier ?',
        },
        {
          answer:
            'Non. Grok est l’assistant de chat de xAI (https://genfeed.ai/grok). Grok Bot est le coéquipier toujours actif qui exécute des routines sur son propre ordinateur dans le cloud.',
          question: 'Grok Bot et Grok, est-ce la même chose ?',
        },
      ],
    },
    hermes: {
      about:
        'Hermes est l’agent open source de Nous Research. Il se connecte à des serveurs MCP distants via Hermes Desktop ou le fichier config.yaml du client de terminal.',
      description:
        'Connectez Hermes à Genfeed avec l’OAuth du navigateur. Apportez le contexte de votre marque, vos brouillons et vos outils de publication à votre agent.',
      extraFaq: [
        {
          answer:
            'Ajoutez Genfeed sous mcp_servers dans ~/.hermes/config.yaml avec l’URL hébergée et auth: oauth. Lancez hermes mcp login genfeed depuis un nouveau terminal, puis redémarrez Hermes ou utilisez /reload-mcp.',
          question:
            'Comment me connecter depuis le client de terminal Hermes ?',
        },
      ],
    },
    muse: {
      about:
        'Meta Muse est l’agent IA personnel de Meta. Il accomplit des tâches par des connecteurs et peut créer un connecteur personnalisé à partir de l’URL d’un serveur MCP distant donnée dans le chat. Il est distinct de Meta AI, l’assistant intégré à Facebook, Instagram et Messenger.',
      description:
        'Intégrez Genfeed à Meta Muse. Connectez-le une fois pour travailler avec vos marques, générer des ressources créatives et préparer des campagnes depuis une conversation.',
      extraFaq: [
        {
          answer:
            'Pas encore. Genfeed se connecte comme connecteur personnalisé de Muse. Collez le prompt de cette page dans un chat Muse et validez le lien de connexion qu’il renvoie.',
          question:
            'Genfeed figure-t-il dans le répertoire de connecteurs de Muse ?',
        },
        {
          answer:
            'Non. Meta AI est l’assistant intégré à Facebook, Instagram et Messenger. Meta Muse est l’agent distinct qui agit par des connecteurs.',
          question: 'Meta Muse et Meta AI, est-ce la même chose ?',
        },
      ],
    },
    openclaw: {
      about:
        'OpenClaw est un agent IA personnel open source que vous faites tourner vous-même. Il charge des serveurs MCP distants : les outils Genfeed sont donc disponibles partout où OpenClaw écoute déjà.',
      description:
        'Connectez votre agent OpenClaw à Genfeed. Ajoutez le guide d’utilisation et les outils créatifs pour des médias, des contenus et des workflows répétables fidèles à votre marque.',
      extraFaq: [
        {
          answer:
            'Non. OpenClaw utilise la configuration MCP distante générique et la même URL de connexion que tous les autres clients.',
          question: 'OpenClaw se configure-t-il différemment ?',
        },
      ],
    },
  },
  commands: {
    authorizeHermes: 'Autoriser Hermes',
    configuration: 'Configuration',
    connectUrl: 'URL de connexion',
    copy: 'Copier',
    copyLabel: (label) => `Copier ${label}`,
    environment: 'Environnement',
    installCommand: 'Commande d’installation',
    verify: 'Vérifier',
  },
  content: {
    breadcrumb: 'Agent Genfeed',
    ctaDescription:
      'Apportez le contexte de votre marque et vos outils créatifs là où vous travaillez déjà.',
    ctaTitle: (name) => `Utilisez Genfeed depuis ${name}.`,
    faqTitle: (name) => `${name} et Genfeed : questions fréquentes`,
    heroDetails: (method) =>
      `${method} · Connexion par le navigateur · Votre espace de travail Genfeed`,
    howTo: (name) => `Comment connecter ${name} à Genfeed`,
    lead: (name) => `Connecté à Genfeed, ${name} peut :`,
    metaTitle: (title) => `${title} : connexion via MCP`,
    othersDescription:
      'Connectez votre agent à votre espace de travail Genfeed.',
    othersTitle: 'Utilisez Genfeed avec d’autres agents IA',
    platformsDescription: (name) =>
      `${name} rédige et programme pour les canaux que vous connectez dans Genfeed, et publie avec votre accord. YouTube est disponible uniquement dans l’application Genfeed.`,
    platformsTitle: (name) =>
      `Sur quelles plateformes ${name} peut-il publier ?`,
    signUp: 'Commencer à créer',
    title: (name) => `Genfeed pour ${name}`,
    viewPricing: 'Voir les tarifs',
    workspaceTitle: (name) => `Votre espace de création, dans ${name}`,
  },
  examples: {
    eyebrow: '02 / D’un brief à du concret',
    figures: [
      {
        alt: 'Campagne produit générée en verre ambré, dans un studio terracotta baigné de soleil',
        asset: 'campaign',
        prompt:
          'Génère des visuels produit d’après mes règles de marque et prépare trois pistes créatives à relire.',
        title: 'Une campagne à votre identité visuelle',
      },
      {
        alt: 'Portrait éditorial généré d’une directrice de création dans un studio bleu',
        asset: 'creator',
        prompt:
          'Transforme mon brief de lancement en concept de vidéo verticale, avec un script et les visuels qui vont avec.',
        title: 'Une histoire pensée pour l’écran',
      },
    ],
    illustrative: 'Exemple de contenu généré',
    intro:
      'Le contexte de votre marque, vos outils créatifs et votre bibliothèque de contenus vous suivent. Ces exemples montrent le type de travail que vous pouvez demander.',
    titleAfter: 'Créez avec Genfeed.',
    titleBefore: (name) => `Planifiez dans ${name}.`,
  },
  installations: {
    chatgpt: {
      destinationLabel: 'Ouvrir ChatGPT',
      instruction:
        'Dans ChatGPT sur le web, ouvrez Réglages → Applications et activez le mode développeur là où votre compte ou espace de travail le permet. Choisissez Créer, nommez l’application Genfeed, collez l’URL du connecteur ci-dessous et sélectionnez OAuth. L’accès MCP complet en lecture et écriture exige l’offre Business ou Enterprise/Edu et l’autorisation de l’espace de travail ; Pro prend en charge la lecture. Si Créer n’est pas disponible, demandez à l’administrateur de votre espace de travail. Genfeed n’est pas encore dans le répertoire public.',
      label: 'Connecter à ChatGPT',
      method: 'Application ChatGPT personnalisée',
    },
    claude: {
      destinationLabel: 'Ouvrir Personnaliser dans Claude',
      instruction: CLAUDE_CONNECTOR,
      label: 'Ajouter à Claude',
      method: 'Connecteur Claude',
    },
    'claude-code': {
      instruction:
        'Lancez `claude mcp add --transport http genfeed --scope user https://mcp.genfeed.ai/mcp` dans votre terminal, puis ouvrez /mcp dans Claude Code, sélectionnez Genfeed et terminez la connexion dans le navigateur. L’URL du connecteur ci-dessous est la même adresse.',
      label: 'Ajouter à Claude Code',
      method: 'Serveur MCP Claude Code',
    },
    'claude-cowork': {
      destinationLabel: 'Ouvrir Personnaliser dans Claude',
      instruction: `${CLAUDE_CONNECTOR} Activez ensuite Genfeed dans votre tâche Cowork.`,
      label: 'Ajouter à Cowork',
      method: 'Connecteur Cowork',
    },
    codex: {
      instruction:
        'Lancez cette commande pour enregistrer la source du plugin Genfeed. Actualisez ou redémarrez Codex, ouvrez Plugins, sélectionnez la source Genfeed et installez Genfeed. L’enregistrement seul n’installe pas le plugin. Terminez l’OAuth lorsqu’il vous est demandé.',
      label: 'Installer dans Codex',
      method: 'Plugin Codex',
    },
    cursor: {
      destinationLabel: 'Ajouter Genfeed à Cursor',
      instruction:
        'Ouvrez le lien d’installation, confirmez le serveur MCP Genfeed dans Cursor et connectez-vous avec l’OAuth Genfeed. Cela installe le connecteur ; le guide d’utilisation est disponible à part dans le dépôt de l’agent.',
      label: 'Ajouter à Cursor',
      method: 'Installation native Cursor',
    },
    gemini: {
      instruction:
        'Lancez cette commande dans Gemini CLI pour installer l’extension Genfeed, avec son guide d’utilisation et son connecteur MCP. Terminez l’authentification dans le client. Cette configuration vaut pour Gemini CLI, pas pour l’application web Gemini.',
      label: 'Installer dans Gemini CLI',
      method: 'Extension Gemini CLI',
    },
    grok: {
      destinationLabel: 'Ouvrir les connecteurs Grok',
      instruction:
        'Ouvrez les connecteurs Grok, choisissez Nouveau connecteur → Personnalisé, collez l’URL MCP de Genfeed et terminez l’OAuth.',
      label: 'Ajouter à Grok',
      method: 'Connecteur Grok',
    },
    'grok-bot': {
      instruction:
        'Collez le prompt de connexion ci-dessous dans votre chat Grok Bot, puis validez dans votre navigateur le lien de connexion Genfeed.',
      label: 'Connecter Grok Bot',
      method: 'Connexion depuis le chat',
    },
    hermes: {
      destinationLabel: 'Ajouter Genfeed à Hermes',
      instruction:
        'Ouvrez le lien d’installation dans Hermes Desktop, confirmez le serveur MCP Genfeed et validez la connexion dans le navigateur. Pour le client de terminal, suivez les instructions de configuration CLI.',
      label: 'Ajouter à Hermes',
      method: 'Connecteur MCP Hermes',
    },
    muse: {
      instruction:
        'Collez le prompt de connexion ci-dessous dans Meta Muse, puis validez dans votre navigateur le lien de connexion Genfeed.',
      label: 'Connecter Meta Muse',
      method: 'Connexion depuis le chat',
    },
    openclaw: {
      instruction:
        'Installez le guide d’utilisation Genfeed avec cette commande, puis configurez le connecteur MCP hébergé dans votre environnement OpenClaw avec l’URL ci-dessous. L’installation du guide seule ne connecte ni n’authentifie Genfeed.',
      label: 'Configurer OpenClaw',
      method: 'Guide d’utilisation + connecteur',
    },
  },
  setup: {
    cliSetup: 'Configuration CLI',
    connectorUrl: 'URL du connecteur Genfeed',
    headingAfter: 'Enfin connectés.',
    headingBefore: 'Vos outils.',
    hermesAuthorization:
      'Fusionnez cette entrée dans ~/.hermes/config.yaml sans remplacer les autres serveurs. Lancez la commande de connexion depuis un nouveau terminal et validez la connexion dans le navigateur, puis redémarrez Hermes ou lancez /reload-mcp.',
    manualConfiguration: 'Avancé : configuration MCP manuelle',
    manualKeyHeading: 'Avancé : clé d’API à portée limitée',
    manualKeyInstruction:
      'Configurez votre client avec la clé à portée limitée, puis vérifiez la connexion.',
    pasteInto: (name) => `À coller dans ${name}`,
    setupPromptIntro: (name) =>
      `Les skills ajoutent le guide d’utilisation Genfeed. Pour connecter aussi votre compte, collez le prompt de configuration dans ${name} avec un accès au shell local.`,
    setupPromptLabel: 'Prompt de configuration',
    signInNote: (name) =>
      `Connectez-vous à Genfeed dans votre navigateur. Demandez ensuite à ${name} d’afficher vos marques pour vérifier la connexion.`,
    skillsOnlyCopy:
      'Les plugins Genfeed empaquetés incluent déjà le guide d’utilisation. Utilisez cette alternative avec skills seuls pour vous connecter par MCP sans plugin Genfeed.',
    skillsOnlyLabel: 'Alternative avec skills seuls',
  },
  shared: {
    capabilities: [
      'Rédiger des posts et les garder en relecture avant toute publication.',
      'Générer images et vidéo à partir du même contexte de marque.',
      'Programmer et publier sur les canaux déjà connectés dans Genfeed.',
      'Lire les performances et lancer les workflows autorisés pour le compte.',
    ],
    examplePrompts: [
      'Rédige trois posts LinkedIn à partir de mon dernier article de blog et garde-les en relecture.',
      'Génère une vidéo produit verticale pour TikTok et programme-la pour vendredi à 9 h.',
      'Montre les posts les plus performants de la semaine dernière sur mes canaux connectés.',
      'Transforme cette transcription de podcast en thread X et en script TikTok.',
    ],
    faq: {
      apiKey: (name) =>
        `Faut-il une clé d’API pour utiliser Genfeed avec ${name} ?`,
      apiKeyAnswerDefault:
        'Non. L’OAuth du navigateur est la voie par défaut. Une clé d’API à portée limitée est l’option avancée pour les clients sans OAuth ; elle reste dans la variable d’environnement GENFEED_API_KEY.',
      apiKeyAnswerOauth:
        'Non. Vous validez l’OAuth dans votre navigateur. Ne collez jamais de clé d’API ni de mot de passe dans le chat.',
      connect: (name) => `Comment connecter ${name} à Genfeed ?`,
      paid: 'Faut-il payer pour commencer ?',
      paidAnswer:
        'Vous pouvez créer un compte et configurer votre marque sans frais. La génération et la publication commencent avec votre premier paiement : 5 $ pour 10 $ de crédits, ou une offre mensuelle ; voir https://genfeed.ai/fr/pricing.',
      publish: (name) => `${name} peut-il publier sans mon accord ?`,
      publishAnswer: (name) =>
        `Par défaut, les brouillons attendent votre relecture dans Genfeed. Pour programmer ou publier, ${name} doit d’abord vous demander confirmation dans votre chat. Genfeed ne peut pas vérifier qu’il l’a fait, sauf pour les newsletters, qui exigent toujours votre validation dans Genfeed. Pour l’exiger sur tous les canaux, activez pour la marque la validation de chaque post par une personne, ou connectez-vous avec une clé API limitée aux brouillons.`,
      source: 'Où trouver le code source et le guide de configuration ?',
      sourceAnswer: (repository, docs) =>
        `Le dépôt de l’agent est ${repository}. La connexion, l’OAuth, les clés d’API et les portées sont documentés sur ${docs}.`,
      url: 'Quelle URL dois-je connecter ?',
      urlAnswer: (url) => `Connectez ce client à : ${url}.`,
      what: (name) => `Qu’est-ce que ${name} ?`,
    },
  },
  visual: {
    alt: 'L’agent Genfeed au travail, à côté de ce qu’il produit.',
    brandContext: 'Contexte de marque',
    creativeTools: 'Outils créatifs',
    preview: 'Aperçu de l’intégration',
    workspace: 'Votre espace de travail',
  },
};
