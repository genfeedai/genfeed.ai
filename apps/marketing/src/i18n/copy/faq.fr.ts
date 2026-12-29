import type { FaqCategoriesBuilder, FaqPageCopy } from './faq-types';

export const FAQ_PAGE_COPY_FR: FaqPageCopy = {
  contactUs: 'Nous contacter',
  description: 'Tarifs, fonctionnalités et accès à Genfeed',
  getStarted: 'Commencer',
  heading: 'Questions fréquentes',
  jumpTo: 'Aller à',
  keepExploring: 'Pour aller plus loin',
  metaDescription:
    'Réponses sur les tarifs, les fonctionnalités, la génération de contenu par IA, l’accès aux plateformes et les caractéristiques techniques de Genfeed.',
  metaTitle: 'FAQ : tarifs, fonctionnalités et accès',
  related: [
    {
      description: 'Gratuit pour commencer, vous payez à la production.',
      href: '/pricing',
      label: 'Tarifs',
    },
    {
      description: 'Tout ce que Genfeed crée, planifie et publie.',
      href: '/features',
      label: 'Fonctionnalités',
    },
    {
      description: 'L’API, la CLI et le serveur MCP, avec des exemples.',
      href: '/developers',
      label: 'Pour les développeurs',
    },
    {
      description: 'Ce qui a été livré à chaque version.',
      href: '/changelog',
      label: 'Journal des modifications',
    },
  ],
  signUpDesktop:
    'Inscrivez-vous et nous répondrons à tout pendant l’onboarding.',
  signUpMobile: 'Inscrivez-vous et nous répondrons pendant l’onboarding.',
  stillHaveQuestions: 'Encore des questions ?',
  subheading: 'Tout ce qu’il faut savoir sur Genfeed',
  title: 'FAQ',
};

export const buildFaqCategoriesFr: FaqCategoriesBuilder = (t) => ({
  contentCreation: {
    name: 'Création de contenu',
    questions: [
      {
        answer:
          'Genfeed prend en charge des modèles d’image, de vidéo, de texte, de voix et de musique de plusieurs fournisseurs. Les modèles disponibles dépendent du format, du déploiement et des fournisseurs configurés. Vous pouvez choisir un modèle dans l’application, laisser votre agent en choisir un, ou utiliser le routage automatique lorsqu’il est disponible.',
        question: 'Quels modèles d’IA utilisez-vous ?',
      },
      {
        answer:
          'Le temps de génération dépend du modèle, de la durée de la production et de la file d’attente du fournisseur. Genfeed affiche l’avancement de la tâche pour que vous reveniez au résultat quand il est prêt.',
        question: 'Combien de temps faut-il pour générer du contenu ?',
      },
      {
        answer:
          'Oui, tout contenu généré peut être modifié, téléchargé et personnalisé avant publication. Vous gardez le plein contrôle de votre contenu.',
        question: 'Puis-je modifier le contenu généré ?',
      },
      {
        answer:
          'Genfeed permet la publication multiplateforme sur YouTube, TikTok, Instagram, X (Twitter), LinkedIn et d’autres. Connectez vos comptes dans Genfeed, puis relisez et planifiez vos publications sur les canaux pris en charge. YouTube est disponible uniquement dans l’application Genfeed.',
        question: 'Sur quelles plateformes puis-je publier ?',
      },
    ],
  },
  features: {
    name: 'Fonctionnalités et accès',
    questions: [
      {
        answer: `${t.payg} comprend une organisation personnelle, des kits de marque illimités, des canaux connectés illimités, des modèles premium routés automatiquement et la publication multiplateforme, sans frais mensuels. ${t.scale} ajoute ${t.scaleCredits} par mois à un meilleur tarif et des limites d’API plus élevées.`,
        question: `Que comprend l’offre ${t.payg} ?`,
      },
      {
        answer: `${t.scale} ajoute des places illimitées, une réserve commune de ${t.scaleCredits}, des espaces de collaboration, des comptes multi-organisations, des marques illimitées, des rôles, des validations partagées, une facturation gérée, un support prioritaire et une analytique avancée.`,
        question: `Quelles fonctionnalités supplémentaires apporte ${t.scale} ?`,
      },
      {
        answer: `${t.enterprise} comprend des conditions de production sur mesure, des organisations et des kits de marque illimités, un accès complet à l’API avec des limites personnalisées, un support Slack dédié et un responsable de compte.`,
        question: `Que comprend ${t.enterprise} ?`,
      },
      {
        answer: `L’accès à l’API est inclus dans chaque offre : ${t.payg} autorise ${t.apiRateLimit} requêtes par minute. ${t.pro}, ${t.scale} et ${t.enterprise} bénéficient de limites plus élevées. Contactez l’équipe commerciale pour les conditions d’API en production.`,
        question: 'Proposez-vous une API ?',
      },
    ],
  },
  general: {
    name: 'Général',
    questions: [
      {
        answer:
          'Genfeed est le studio de contenu que vous pilotez depuis votre propre agent. Vidéo, images, publications, articles, newsletters et voix, réalisés selon votre marque, publiés et suivis.',
        question: 'Qu’est-ce que Genfeed ?',
      },
      {
        answer:
          'Non. Genfeed crée et gère tout ce que vous publiez : vidéos courtes, images, publicités, publications et fils, articles, newsletters, vidéos avec présentateur et voix. Il couvre aussi ce qui précède et suit le fichier : tendances, planification, publication et analytique.',
        question: 'Genfeed ne sert-il qu’à la vidéo ?',
      },
      {
        answer: `Genfeed propose des guides de configuration MCP pour ${t.agentNames}. Chaque agent a sa propre page de configuration sur ce site, et le tableau de bord montre ce que votre agent a produit.`,
        question: 'Quels agents fonctionnent avec Genfeed ?',
      },
      {
        answer:
          'Oui. Tout agent connecté via MCP, Claude compris, peut générer des images, de la vidéo et de l’audio avec le contexte de votre marque.',
        question: 'Mon agent peut-il créer des images et des vidéos ?',
      },
      {
        answer:
          'Genfeed s’adresse aux créateurs, aux agences, aux marketeurs et aux fondateurs qui produisent et publient du contenu sur plusieurs canaux et veulent en retrouver les résultats au même endroit.',
        question: 'À qui s’adresse Genfeed ?',
      },
      {
        answer: `Connectez l’agent que vous utilisez déjà, ou inscrivez-vous sur le tableau de bord, et configurez votre marque gratuitement. La génération et la publication commencent avec votre premier paiement : ${t.starterPrice} pour le pack de départ, ou un forfait. ${t.creator} (${t.creatorPrice}/mois) et ${t.pro} (${t.proPrice}/mois, ${t.proCredits} inclus) conviennent à une personne. ${t.team} (${t.teamPrice}/mois) ajoute ${t.teamSeats} places, et ${t.scale} (${t.scalePrice}/mois, ${t.scaleCredits} inclus) sert à gérer le contenu de nombreux clients.`,
        question: 'Comment démarrer ?',
      },
    ],
  },
  pricing: {
    name: 'Tarifs',
    questions: [
      {
        answer: `Les crédits achètent la production : 1 crédit vaut un centime au tarif de l’offre ${t.payg}. Configurer votre marque est gratuit, et la génération et la publication commencent avec votre premier paiement. Les abonnements incluent des crédits mensuels et des limites d’API plus élevées. Les crédits de ${t.scale} sont ${t.creditAdvantage} moins chers, et les places partagées commencent avec ${t.team}.`,
        question: 'Comment fonctionne la tarification ?',
      },
      {
        answer: `${t.payg} : sans abonnement, des packs de crédits dès ${t.paygMinPurchase}. ${t.creator} : ${t.creatorPrice}/mois, avec ${t.creatorCredits} par mois. ${t.pro} : ${t.proPrice}/mois, avec toutes les applications et ${t.proCredits}. ${t.team} : ${t.teamPrice}/mois, avec ${t.teamSeats} places et ${t.teamCredits}. ${t.scale} : ${t.scalePrice}/mois, avec des places illimitées et une réserve commune de ${t.scaleCredits}. ${t.enterprise} : sur mesure.`,
        question: 'Quelles sont les offres ?',
      },
      {
        answer: `Oui. L’accès à l’API est inclus dans chaque offre, au même prix en crédits. Générez depuis votre agent, dans l’application ou par le code, avec le même solde de crédits. ${t.payg} autorise ${t.apiRateLimit} requêtes par minute, ${t.pro} et ${t.scale} bénéficient de limites plus élevées, et ${t.enterprise} de limites sur mesure.`,
        question: 'Existe-t-il une API ?',
      },
      {
        answer: `Pas sur Genfeed Cloud. Configurer votre marque est gratuit, et la génération et la publication commencent avec votre premier paiement : le pack de départ à ${t.starterPrice}, des crédits ${t.payg} dès ${t.paygMinPurchase} sans frais mensuels, ou un forfait. La voie gratuite, c’est l’auto-hébergement du noyau open source.`,
        question: 'Existe-t-il une offre gratuite ?',
      },
      {
        answer: `${t.imageCredits ? `Une image FLUX.3 coûte ${t.imageCredits.isRange ? 'de ' : ''}${t.imageCredits.text} crédits en 1K à 2K. Le prix des vidéos` : 'Le prix des images, vidéos'}, avatars, voix et articles dépend du modèle et de la longueur : le prix du fournisseur plus ${t.generationMarkup === null ? 'une marge fixe' : `${t.generationMarkup} %`}. Chaque tâche affiche son prix avant son lancement, et vous pouvez recharger le montant de votre choix à partir de ${t.paygMinPurchase}.`,
        question: 'Combien coûte une production ?',
      },
      {
        answer: `Les marques et les canaux connectés sont illimités. ${t.payg} inclut une organisation ; ${t.scale} et ${t.enterprise} ajoutent des workflows multi-organisations, des places, des validations partagées et des limites d’API plus élevées.`,
        question: 'Combien de marques et de canaux puis-je connecter ?',
      },
      {
        answer: `${t.scale} s’adresse aux agences et aux équipes qui ont besoin d’espaces de travail partagés, de frontières entre organisations, de systèmes de marque, de validations, d’une réserve de crédits commune, d’une facturation gérée et d’un support prioritaire.`,
        question: `Quand ai-je besoin de ${t.scale} ?`,
      },
    ],
  },
  technical: {
    name: 'Technique',
    questions: [
      {
        answer:
          'Vidéos : MP4, MOV. Images : PNG, JPG, WebP. Voix : MP3, WAV. Articles : Markdown, HTML, texte brut. Tous les exports sont optimisés pour les réseaux sociaux.',
        question: 'Quels formats de fichier prenez-vous en charge ?',
      },
      {
        answer:
          'Votre espace de travail contrôle l’accès à votre contenu. La génération dans le cloud envoie au fournisseur du modèle choisi les données nécessaires à la tâche. Les droits sur le contenu et le traitement des données dépendent du fournisseur et de votre déploiement ; consultez notre Politique de confidentialité et nos Conditions pour le détail.',
        question: 'Mon contenu est-il sécurisé ?',
      },
      {
        answer:
          'Oui, vous pouvez supprimer votre compte et toutes les données associées à tout moment. Les crédits inutilisés ne sont pas remboursables après la suppression du compte.',
        question: 'Puis-je supprimer mon compte et mes données ?',
      },
      {
        answer: `Oui. ${t.scale} inclut un support prioritaire. ${t.enterprise} inclut un canal Slack dédié et un responsable de compte.`,
        question: 'Proposez-vous un support client ?',
      },
    ],
  },
});
