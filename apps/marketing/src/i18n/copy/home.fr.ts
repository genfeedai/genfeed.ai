import { PLAN_COPY } from '@genfeedai/pricing';
import type { HomeCopy } from './home-types';

export const HOME_COPY_FR: HomeCopy = {
  agentFamilies: {
    Claude: 'Chat, Cowork ou Code',
    'Gemini CLI': 'Installez l’extension CLI',
    Grok: 'Chat ou Grok Bot',
    Hermes: 'Application de bureau ou terminal',
    'Meta Muse': 'Connexion depuis un chat',
    OpenAI: 'ChatGPT ou Codex',
    OpenClaw: 'Playbook et configuration MCP',
    Cursor: 'Connexion dans votre éditeur',
  },
  agents: {
    body: 'Ajoutez Genfeed via MCP et travaillez là où vous travaillez déjà. Le tableau de bord sert à relire les brouillons, publier et voir ce qui a marché.',
    title: 'Commencez dans votre agent',
    appOnlyNote:
      'Les chaînes YouTube connectées fonctionnent uniquement dans l’application Genfeed. Leurs données et actions sont exclues de notre serveur MCP, de l’API externe et des connecteurs pour agents IA.',
  },
  asks: {
    body: 'Partez d’un brief ou d’une référence. Genfeed crée des brouillons avec le contexte de votre marque. Relisez-les, puis publiez sur vos canaux connectés.',
    cta: 'Voir ce que fait l’agent',
    prompts: [
      {
        ask: 'Fais-moi un diaporama TikTok sur ce produit',
        hrefLabel: 'Pour les créateurs',
        result:
          'Six brouillons de slides, une accroche, une légende et un appel à l’action, prêts à relire.',
      },
      {
        ask: 'Vingt variantes de pub pour ce client, en 9:16 et 1:1',
        hrefLabel: 'Pour les agences',
        result:
          'Un lot dans chaque format, aux couleurs de sa marque, en attente de relecture avant toute diffusion.',
      },
      {
        ask: 'Transforme cette vidéo en article et publie-le',
        hrefLabel: 'Pour les fondateurs',
        result:
          'Un brouillon d’article dans votre voix et une couverture générée, prêts à relire.',
      },
      {
        ask: 'Fais vivre ce personnage pendant un mois',
        hrefLabel: 'Pour les influenceurs IA',
        result:
          'Un mois de publications avec un seul visage et une seule voix, prêtes à relire et à planifier.',
      },
      {
        ask: 'Propose cinq angles pour cette campagne',
        hrefLabel: 'Pour les marketeurs',
        result:
          'Cinq angles prêts à relire, avec les données de performance disponibles après publication.',
      },
      {
        ask: 'Shoote ce produit pour tous les canaux',
        hrefLabel: 'Pour l’e-commerce',
        result:
          'Photos, vidéo et textes pour chaque plateforme, à partir du produit que vous vendez déjà.',
      },
    ],
    title: 'Demandez le travail, pas le fichier',
  },
  cta: { title: 'Commencez par un seul brief' },
  faq: { readAll: 'Lire toutes les réponses', title: 'Questions' },
  hero: {
    agentsLabel: 'Fonctionne avec votre agent',
    body: 'Les agents repèrent les tendances, créent vidéo, images, posts et articles aux couleurs de votre marque, publient sur vos canaux et suivent ce qui marche.',
    connectAgent: 'Connecter un agent',
    copyPrompt: {
      copied: 'Copié',
      errorMessage: 'La copie a échoué. Réessayez.',
      label: 'Copier le prompt',
      successMessage: 'Prompt copié. Collez-le dans votre agent.',
    },
    start: (price) => `Commencer pour ${price}`,
    signUp: 'Commencer',
    title: 'Votre studio de contenu, piloté par des agents',
    titleLead: 'Votre studio de contenu, piloté par',
    videoAlt:
      'Images de créateur générées qui défilent derrière le titre de Genfeed',
  },
  how: {
    askMock: {
      answer:
        'C’est fait. Un article et cinq posts vous attendent dans votre tableau de bord.',
      badges: ['1 article', '5 posts', '1 image de couverture'],
      prompt: 'Transforme cette vidéo en article et en une semaine de posts.',
    },
    body: 'Votre agent fait le travail. La mémoire de marque, les brouillons et les résultats vivent dans un seul tableau de bord.',
    connectMock: { connect: 'Connecter', connected: 'Connecté' },
    eyebrow: 'Comment ça marche',
    reviewRows: [
      { label: 'Article', state: 'À relire' },
      { label: 'Newsletter', state: 'À relire' },
      { label: 'Post LinkedIn', state: 'Planifié' },
      { label: 'Reel', state: 'Publié' },
    ],
    steps: [
      {
        description:
          'Ajoutez Genfeed à Claude, ChatGPT, Codex, Cursor ou à n’importe quel client MCP. Une seule connexion.',
        title: 'Connecter',
      },
      {
        description:
          'Briefez votre agent avec vos propres mots, ou déposez une référence. Il travaille à partir du contexte de votre marque.',
        title: 'Demander',
      },
      {
        description:
          'Ouvrez le tableau de bord pour valider les brouillons, publier sur vos canaux et voir ce qui a marché.',
        title: 'Relire',
      },
    ],
    title: 'Connecter, demander, relire',
  },
  loop: {
    body: 'Un générateur vous remet un fichier. Genfeed gère toute la boucle pour l’ensemble de vos contenus : le brief suivant part de ce qui a marché.',
    eyebrow: 'Ce qu’il gère',
    scene: {
      again: 'Écrire un autre',
      captions: {
        draft: 'Un brouillon, écrit pour votre marque',
        published: 'En ligne sur chaque canal',
        scheduled: 'Le même post, programmé',
      },
      channels: 'Canaux',
      later: 'Programmer',
      now: 'Maintenant',
      schedule: 'Programmer',
      scheduledFor: 'ven. 12 déc. · 9:00',
      states: {
        draft: 'Brouillon',
        published: 'Publié',
        ready: 'Prêt',
        scheduled: 'Programmé',
      },
      when: 'Quand',
    },
    steps: [
      {
        description:
          'Partez de ce qui fonctionne sur votre marché, pas d’une page blanche.',
        title: 'Tendances',
      },
      {
        description:
          'Remixez-le dans chaque format que vous publiez, aux couleurs de votre marque.',
        title: 'Créer',
      },
      {
        description: 'Relisez, planifiez et publiez sur vos canaux connectés.',
        title: 'Publier',
      },
      {
        description:
          'Voyez quelles publications ont marché et ajoutez les meilleures à la mémoire de votre marque.',
        title: 'Analytics',
      },
    ],
    title: 'Il ne s’arrête pas au fichier',
  },
  market: {
    adsCaption:
      'Publicités : les mêmes tendances, aux couleurs de votre marque',
    ads: [
      { cta: 'Acheter', headline: 'Le glass skin commence par l’eau' },
      { cta: 'Voir le coffret', headline: 'Le skin cycling, simplifié' },
      { cta: 'En savoir plus', headline: 'Une routine barrière pour ce soir' },
    ],
    body: 'Voyez ce qui est en tendance sur votre marché et quelles publicités vos concurrents diffusent en continu. Choisissez-en une, et Genfeed la remixe aux couleurs de votre marque.',
    everyAccountBody: (freeScans) =>
      `Le flux partagé des tendances du marché, une analyse de tendances et une analyse des publicités concurrentes à vous (${freeScans} chacune), et l’enregistrement et le remix de ce qu’elles trouvent.`,
    everyAccountTitle: 'Tous les comptes',
    eyebrow: 'Avant le brief',
    planBody: (proScans, scaleScans) =>
      `Plus d’analyses : ${proScans} avec Pro, ${scaleScans} avec Scale. Les concurrents que vous suivez sont réanalysés pour vous, et les vidéos tendance se lisent dans Genfeed.`,
    planTitle: 'Avec une offre',
    remixedChip: 'Votre marque',
    remixedFrom: 'Remixé à partir de',
    remixAnother: 'Remixer une autre',
    seePlans: 'Voir les offres',
    sendRemix: 'Envoyer en remix',
    title: 'Partez de ce qui marche déjà',
    trendsCaption: 'Tendances : ce qui marche dans votre niche',
    trendsLabel: 'Tendance en soin de la peau',
  },
  meta: {
    description:
      'Genfeed est le studio de contenu que vous pilotez depuis votre propre agent. Vidéo, images, posts, articles, newsletters et voix, réalisés aux couleurs de votre marque, publiés et suivis.',
    title: 'Genfeed.ai | Votre studio de contenu, piloté par des agents',
  },
  outputs: [
    {
      alt: 'Photographie produit générée pour une campagne de lancement',
      label: 'Images',
      title: 'Visuels produit et campagne',
    },
    {
      alt: 'Vidéo courte générée, mise en scène pour une campagne de reels',
      label: 'Vidéo courte',
      title: 'Reels, TikToks et Shorts',
    },
    {
      alt: 'Création publicitaire générée pour une campagne payante',
      label: 'Publicités',
      title: 'Des créations dans chaque format',
    },
    {
      alt: 'Mise en page éditoriale générée pour un article de fond',
      label: 'Articles et newsletters',
      title: 'Du long format, rédigé et mis en page',
    },
    {
      alt: 'Séquence de présentateur générée pour un contenu parlé',
      label: 'Vidéo avec présentateur',
      title: 'Un visage, une voix',
    },
    {
      alt: 'Production vocale générée pour une campagne de podcast',
      label: 'Voix et audio',
      title: 'Voix off et podcasts',
    },
  ],
  priceLine: {
    link: 'Voir les tarifs',
    text: (startPrice, startCredits) =>
      `Payez ${startPrice}, recevez ${startCredits} de crédits.`,
  },
  pricing: {
    subtitles: {
      creator: 'Créateurs solo',
      enterprise: 'Accompagnement',
      payg: 'Crédits seulement',
      pro: 'Marques',
      scale: 'Agences',
    },
    title: 'Ce que ça coûte',
    viewAll: 'Voir toutes les offres',
  },
  product: {
    ads: {
      cta: 'Acheter',
      destination: 'Chaque format, prêt pour le compte publicitaire',
      headline: 'Huit heures d’hydratation. Un seul geste.',
      label: 'Publicités',
    },
    articles: {
      destination: 'Votre blog',
      dek: 'La peau sèche vient rarement de la crème. Tout commence une étape plus tôt.',
      headline: 'Pourquoi l’hydratation commence avant la crème',
      label: 'Articles',
      readTime: '5 min de lecture',
    },
    badge: '8 brouillons prêts à relire',
    body: 'Demandez une fois et toute la campagne revient : vidéo, images, publicités, posts, articles, newsletters et voix. Aux couleurs de votre marque, au bon format pour chaque canal, prête à relire.',
    eyebrow: 'Pas seulement de la vidéo',
    images: {
      destination: 'Instagram, Pinterest, votre boutique',
      label: 'Images',
    },
    opening: {
      adHeadline: 'Protégée en un geste.',
      alts: {
        image: 'Un stick solaire posé sur du sable chaud',
        presenter: 'Une présentatrice qui boit un café dans un lieu lumineux',
        video:
          'Une main qui tient un stick solaire en voiture au coucher du soleil',
      },
      articles: {
        dek: 'On l’applique souvent une seule fois. C’est l’après-midi qu’on oublie.',
        headline: 'Le geste solaire que tout le monde oublie',
        readTime: '4 min de lecture',
      },
      newsletters: {
        body: 'Bonjour Anna, le stick solaire Dune part lundi. Il tient dans la poche.',
        cta: 'Voir le stick',
        preview: 'Un geste, rien qui coule.',
        subject: 'Le solaire qui tient en poche',
      },
      posts: {
        professionalText:
          'Le stick solaire Dune sort lundi. Une protection qui tient dans la poche.',
        text: 'Un geste et on sort. Le stick solaire arrive lundi.',
      },
      request: 'Lance le stick solaire pour l’été.',
    },
    newsletters: {
      body: 'Bonjour Anna, le sérum Dune Hydra part vendredi. Voici ce qu’il contient.',
      cta: 'Voir le sérum',
      destination: 'Votre liste',
      label: 'Newsletters',
      preview: 'Huit heures d’hydratation, en un geste.',
      subject: 'Le sérum arrive vendredi',
      subjectLabel: 'Objet',
    },
    posts: {
      destination: 'X, LinkedIn, Threads',
      handle: '@maisondune',
      label: 'Posts',
      name: 'Maison Dune',
      professionalText:
        'Le sérum Dune Hydra sort vendredi. Huit heures d’hydratation, un geste.',
      text: 'Votre peau boit en premier. Huit heures d’hydratation en un seul geste. Dès vendredi.',
    },
    presenter: {
      destination: 'Un visage, une voix',
      label: 'Vidéo avec présentateur',
    },
    request: 'Lance le sérum hydratant cette semaine.',
    title: 'Un seul agent pour tout votre contenu',
    video: {
      destination: 'Reels, TikTok, Shorts',
      label: 'Vidéo courte',
    },
    voice: {
      destination: 'Voix off et podcasts',
      label: 'Voix',
    },
    youAsked: 'Vous avez demandé',
  },
  providers: {
    body: (modelCount, providerCount) =>
      `${modelCount} modèles de ${providerCount} fournisseurs sont listés ici. Auto en prend un qui convient à chaque brief, ou vous choisissez. À partir de ${PLAN_COPY.pro.name}, vous pouvez utiliser vos propres clés de fournisseur.`,
    cta: 'Voir tous les modèles',
    title: 'Tous les modèles, en automatique ou au choix',
  },
};
