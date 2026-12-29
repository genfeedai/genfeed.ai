import type { PricingCopyBuilder, ScanLimitToken } from './pricing-types';

function scanLimit(limit: ScanLimitToken): string {
  if (limit === null) return 'Illimité';
  if (limit.per === 'week') return `${limit.max} par semaine`;
  if (limit.per === 'day') return `${limit.max} par jour`;
  return `${limit.max} toutes les ${limit.hours} heures`;
}

function freeScans(limit: ScanLimitToken): string {
  if (limit === null) {
    return 'Analyses de tendances et de publicités concurrentes illimitées';
  }
  const plural = limit.max === 1 ? '' : 's';
  const window =
    limit.per === 'week'
      ? 'par semaine'
      : limit.per === 'day'
        ? 'par jour'
        : `toutes les ${limit.hours} heures`;
  return `${limit.max} analyse${plural} de tendances et ${limit.max} analyse${plural} de publicités concurrentes ${window}`;
}

export const buildPricingCopyFr: PricingCopyBuilder = (t) => {
  const payg = 'Paiement à l’usage';
  const trialOffer = `Il n’y a pas de crédits gratuits. Commencez avec ${t.usd(t.starterPayUsd)} : cela donne ${t.usd(t.starterValueUsd)} de crédits, et Genfeed écrit avec eux vos premiers posts X, Instagram et LinkedIn pendant qu’il lit votre marque.`;
  const term =
    t.launch === null
      ? null
      : `${t.launch.months} mois à ${t.usd(t.launch.launchPrice)}, puis ${t.usd(t.launch.price)}`;
  const proWithPrice = `${t.proName} (${t.usd(t.proPrice)}/mois)`;
  const teamWithPrice = `${t.teamName} (${t.usd(t.teamPrice)}/mois)`;
  const scaleWithPrice = `${t.scaleName} (${t.usd(t.scalePrice)}/mois)`;

  return {
    compare: {
      featureHeader: 'Fonctionnalité',
      included: 'Inclus',
      labels: {
        adScans: 'Analyses des publicités concurrentes',
        agentModel: 'Modèle de l’agent',
        api: 'Requêtes API',
        brands: 'Marques et canaux',
        byok: 'Votre propre clé',
        credits: 'Crédits inclus / mois',
        inbox: 'Boîte de réception et workflows',
        playTrends: 'Lire les vidéos tendance dans Genfeed',
        postsPerDay: 'Publications par jour, par compte',
        quality: 'Tous les niveaux de qualité, Ultra compris',
        rescan: 'Concurrents suivis réanalysés pour vous',
        saveRemix: 'Enregistrer et remixer ce qu’une analyse trouve',
        seats: 'Places',
        storage: 'Stockage des vidéos non publiées',
        training: 'Entraînement du modèle de marque',
        trendScans: 'Analyses des tendances de votre niche',
        trendsFeed: 'Flux des tendances du marché',
        workspaces: 'Espaces de travail clients',
      },
      title: 'Comparer les offres',
      words: {
        afterTopUp: 'Après une recharge',
        apiPerMinute: (rate) => `${rate}/min`,
        custom: 'Sur mesure',
        days: (count) => `${count} jours`,
        default: 'Par défaut',
        number: t.fmt,
        postsAfterTopUp: (count) => `${count} après une recharge`,
        postsRange: (min, max) => `${min} à ${max}`,
        scans: scanLimit,
        unlimited: 'Illimité',
        yourChoice: 'Votre choix',
      },
    },
    cta: {
      connectAgent: 'Connecter un agent',
      related: [
        {
          description: 'Tout ce que Genfeed crée, planifie et publie.',
          href: '/features',
          label: 'Fonctionnalités',
        },
        {
          description: 'Les réponses aux questions les plus courantes.',
          href: '/faq',
          label: 'FAQ',
        },
        {
          description: 'L’API, la CLI et le serveur MCP, avec des exemples.',
          href: '/developers',
          label: 'Pour les développeurs',
        },
      ],
      relatedTitle: 'Pour aller plus loin',
      signUp: 'Commencer',
      title: `Configurez votre marque gratuitement, puis commencez avec ${t.usd(t.starterPayUsd)}.`,
    },
    doneWithYou: {
      cta: 'Réserver un appel',
      includes: [
        'Du contenu chaque jour',
        'Appel de bilan hebdomadaire',
        'Bilan mensuel des KPI',
        'Engagement de 3 mois',
        'Usage et pub en supplément',
      ],
      name: 'Fait avec vous',
    },
    faq: {
      items: [
        { answer: trialOffer, question: 'Comment commencer ?' },
        {
          answer: `Plus d’analyses de votre niche et des publicités concurrentes : ${scanLimit(t.scans.creator)} avec Creator, ${scanLimit(t.scans.pro)} avec Pro, ${scanLimit(t.scans.team)} avec Team et ${scanLimit(t.scans.scale)} avec Scale, contre ${scanLimit(t.scans.free)} avec ${payg}. Une offre payante réanalyse aussi les concurrents que vous suivez, lit les vidéos tendance dans Genfeed, et ajoute la boîte de réception, les workflows, plus de publications par jour et le choix du modèle de votre agent. Enregistrer et remixer ce qu’une analyse trouve est ouvert à tous les comptes.`,
          question: 'Que débloque une offre payante ?',
        },
        {
          answer:
            'Vous voyez le prix de chaque tâche en crédits avant son lancement. Les crédits viennent avec votre offre ou d’une recharge en paiement à l’usage.',
          question: 'Comment fonctionnent les crédits ?',
        },
        ...(term === null
          ? []
          : [
              {
                answer: `${term}.`,
                question: `Combien de temps dure le tarif de lancement de ${t.proName} ?`,
              },
            ]),
        {
          answer: `Les vidéos non publiées sont conservées ${t.retentionPaygDays} jours en paiement à l’usage et ${t.retentionSubscriptionDays} jours avec un abonnement. Une vidéo rattachée à une publication planifiée, en pause, en cours de publication, publiée ou en échec est conservée. Une vidéo rattachée uniquement à un brouillon ou à une publication annulée ou ignorée ne l’est pas. Les images ne sont pas concernées. Téléchargez une vidéo avant son expiration pour la garder.`,
          question: 'Combien de temps mes vidéos sont-elles conservées ?',
        },
        {
          answer:
            'Oui pour les images, la vidéo et la voix, ou laissez le routage automatique choisir. Avec une offre payante, vous choisissez aussi le modèle avec lequel votre agent réfléchit.',
          question: 'Puis-je choisir le modèle d’IA ?',
        },
        {
          answer:
            'Oui. Connectez Claude, ChatGPT, Codex, Cursor ou n’importe quel client MCP. Votre agent rédige et planifie avec le contexte de votre marque, et vous relisez et publiez depuis le tableau de bord. Votre agent peut aussi générer des images, de la vidéo et de l’audio.',
          question: 'Puis-je utiliser mon propre agent ?',
        },
        {
          answer: `Oui, avec toutes les offres. ${t.creatorName}, ${t.proName}, ${t.teamName} et ${t.scaleName} ont des limites plus élevées.`,
          question: 'Existe-t-il une API ?',
        },
      ],
      title: 'Questions',
    },
    trialOffer,
    jsonLd: {
      description: `Configurez votre marque gratuitement, puis commencez avec ${t.usd(t.starterPayUsd)}. ${proWithPrice} ajoute toutes les applications et des crédits mensuels. ${scaleWithPrice} ajoute des places et des espaces de travail clients illimités pour les agences. L’offre Fait avec vous démarre à ${t.usd(t.doneWithYouMonthlyPrice)}/mois, avec un engagement de 3 mois : nous gérons votre contenu avec vous.`,
      name: 'Tarifs Genfeed',
      offers: {
        enterprise:
          'Offre Enterprise avec conditions de production sur mesure, limites d’API personnalisées et support dédié.',
        payg: 'Crédits payés à la production, sans frais mensuels. Achetez des packs de crédits pour des images, des vidéos, de la voix et des articles.',
        creator: `Pour les créateurs en solo : les applications payantes, ${t.fmt(t.creatorCredits)} crédits par mois, des exports propres et le modèle d’agent de votre choix.`,
        pro: `Pour les créateurs et les marques uniques : toutes les applications, une réserve de ${t.fmt(t.proCredits)} crédits, des exports propres et le modèle d’agent de votre choix.`,
        team: `Pour les petites équipes et agences : ${t.fmt(t.teamSeats)} places, ${t.fmt(t.teamWorkspaces)} espaces de travail clients, une réserve commune de ${t.fmt(t.teamCredits)} crédits et des limites d’API plus élevées.`,
        scale: `Pour les agences : places et espaces de travail clients illimités, une réserve commune de ${t.fmt(t.scaleCredits)} crédits, des exports propres, l’entraînement du modèle de marque et des limites d’API plus élevées.`,
      },
      productDescription:
        'Le studio de contenu que vous pilotez depuis votre propre agent : créez, relisez, publiez et suivez vidéos, images, voix et contenus marketing.',
    },
    meta: {
      description: `${proWithPrice} pour les créateurs, ${teamWithPrice} pour les équipes, ${scaleWithPrice} pour les agences, Fait avec vous dès ${t.usd(t.doneWithYouMonthlyPrice)}/mois, sur rendez-vous.`,
      title: 'Tarifs : Creator, Pro, Team, Scale et paiement à l’usage',
    },
    outputs: {
      creditsRange: (credits, maxCredits) =>
        maxCredits === undefined
          ? `${t.fmt(credits)} crédits`
          : `${t.fmt(credits)}–${t.fmt(maxCredits)} crédits`,
      labels: [
        'Image (1K–2K)',
        'Image (4K)',
        'Vidéo courte (8 s)',
        'Clip avec avatar (4 s)',
        'Voix off (1 000 caractères)',
        'Article / publication SEO',
      ],
      note: (markupPercent) =>
        `Les prix des images valent pour FLUX.3 et ceux des vidéos pour MiniMax H3 en 768P et en 2K, sans vidéo de référence. Les autres modèles sont tarifés par modèle au prix du fournisseur plus ${markupPercent === null ? 'une marge fixe' : `${markupPercent} %`}, et Studio affiche les crédits exacts avant le lancement.`,
      priceInStudio: 'Dans Studio',
      pricedByLength: 'Selon la longueur',
      title: 'Combien coûte une production',
    },
    planCtas: {
      creator: `Démarrer ${t.creatorName}`,
      payg: 'Acheter des crédits',
      pro: `Démarrer ${t.proName}`,
      scale: `Démarrer ${t.scaleName}`,
      team: `Démarrer ${t.teamName}`,
    },
    planFeatures: {
      creator: [
        `Analyses de tendances et de publicités concurrentes : ${scanLimit(t.scans.creator)} chacune`,
        'Boîte de réception et workflows',
        `${t.postsMin} à ${t.postsMax} publications par jour et par compte`,
        'Choix du modèle de l’agent',
        `${t.fmt(t.apiRateCreator)} requêtes API/min`,
      ],
      payg: [
        freeScans(t.scans.free),
        '1 place, 1 espace de travail',
        'Marques et canaux illimités',
        `${t.fmt(t.apiRateFree)} requêtes API/min`,
      ],
      pro: [
        `Analyses des tendances de votre niche : ${scanLimit(t.scans.pro)}`,
        `Analyses des publicités concurrentes : ${scanLimit(t.scans.pro)}`,
        'Concurrents suivis réanalysés pour vous',
        'Lecture des vidéos tendance dans Genfeed',
        'Boîte de réception et workflows',
        `${t.postsMin} à ${t.postsMax} publications par jour et par compte`,
        'Choix du modèle de l’agent',
        'Votre propre clé',
      ],
      scale: [
        `Analyses de tendances et de publicités concurrentes : ${scanLimit(t.scans.scale)} chacune`,
        `Tout ce qui est inclus dans ${t.teamName}`,
        'Places et espaces de travail clients illimités',
        'Entraînement du modèle de marque',
        `${t.fmt(t.apiRateScale)} requêtes API/min`,
      ],
      team: [
        `Analyses de tendances et de publicités concurrentes : ${scanLimit(t.scans.team)} chacune`,
        `Tout ce qui est inclus dans ${t.proName}`,
        `${t.fmt(t.teamSeats)} places`,
        `${t.fmt(t.teamWorkspaces)} espaces de travail clients`,
        `${t.fmt(t.apiRateTeam)} requêtes API/min`,
      ],
    },
    plans: {
      creditsIncluded: (credits) => `${t.fmt(credits)} crédits inclus`,
      customCreditTerms: 'Conditions de crédits sur mesure',
      enterpriseLink: 'Conditions sur mesure ? Parlez-nous d’Enterprise',
      from: 'Dès',
      getStarted: 'Commencer',
      launchBadge: 'Tarif de lancement',
      launchTerm: term,
      monthlySubscription: 'Abonnement mensuel',
      noMonthlyFee: 'Sans frais mensuels',
      paygName: payg,
      perMonth: '/mois',
      topUpFrom: `Recharge dès ${t.usd(t.paygMinPurchase)}`,
      retainer: 'Accompagnement',
    },
    title: 'Tarifs',
  };
};
