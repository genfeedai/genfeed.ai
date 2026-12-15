export const definitions: Readonly<Record<string, string>> = {
  'dolly-in':
    'La caméra avance physiquement vers le sujet, à focale constante.',
  'dolly-out': 'La caméra recule physiquement, sans changer d’objectif.',
  'push-in':
    'Une avancée courte et délibérée vers le sujet, qui finit sur un cadre plus serré.',
  'pull-out':
    'Un recul court qui élargit le cadre et fait réapparaître le décor.',
  'trucking-left':
    'La caméra se déplace latéralement vers la gauche, parallèlement à l’action, sans pivoter.',
  'trucking-right':
    'La caméra se déplace latéralement vers la droite, parallèlement à l’action, sans pivoter.',
  'pedestal-up': 'La caméra s’élève verticalement en restant de niveau.',
  'pedestal-down': 'La caméra descend verticalement en restant de niveau.',
  pan: 'La caméra pivote horizontalement depuis un point fixe.',
  tilt: 'La caméra pivote verticalement depuis un point fixe.',
  'whip-pan': 'Un panoramique si rapide que l’image devient un filé flou.',
  'arc-shot':
    'La caméra décrit une courbe autour du sujet, en général à distance constante.',
  orbit: 'Un mouvement continu d’environ 360 degrés autour du sujet.',
  'crane-shot':
    'La caméra, portée par une grue, parcourt un grand trajet vertical et horizontal.',
  'jib-sweep':
    'Un mouvement de bras plus court qui balaie en arc un petit plateau.',
  'steadicam-follow':
    'Une caméra stabilisée, portée à pied, qui flotte derrière, à côté ou devant le sujet.',
  'tracking-shot':
    'La caméra accompagne le sujet, à la même vitesse et dans la même direction.',
  handheld:
    'La caméra est tenue à la main et garde de légers tremblements humains.',
  'locked-off': 'La caméra est fixe sur un trépied, sans pivot ni déplacement.',
  roll: 'La caméra tourne sur l’axe de l’objectif et l’horizon bascule.',
  'fpv-drone':
    'Un vol de drone en vue subjective, rapide, à travers des passages étroits.',
  snorricam:
    'Une caméra fixée au corps : la personne reste fixe et le monde défile derrière.',
  'speed-ramp':
    'La vitesse change en plein plan, par exemple du temps réel au ralenti.',
  'slow-motion': 'L’action se déroule bien plus lentement qu’en temps réel.',
  'time-lapse':
    'Des images prises à longs intervalles, qui condensent des heures en secondes.',
  'dolly-zoom':
    'La caméra avance ou recule pendant que le zoom fait l’inverse : le fond se déforme, le sujet reste stable.',
  'extreme-close-up':
    'Un seul détail remplit le cadre : un œil, une bouche, une bague.',
  'close-up':
    'La tête et les épaules, ou un objet assez grand pour lire l’émotion ou la texture.',
  'medium-close-up':
    'Cadre à partir de la poitrine, avec le visage et un peu de gestuelle.',
  'medium-shot':
    'Cadre à partir de la taille, qui équilibre gestuelle et décor.',
  'cowboy-shot':
    'Cadre à mi-cuisse, choisi à l’origine pour garder le holster à l’image.',
  'full-shot':
    'Le corps entier, de la tête aux pieds, avec un peu d’espace en haut et en bas.',
  'wide-shot': 'Le sujet est assez petit pour que le lieu partage le cadre.',
  'extreme-wide-shot':
    'Un cadre de paysage où les personnages sont minuscules ou absents.',
  'ultra-wide':
    'Une focale très courte qui étire l’espace et exagère les objets proches.',
  'two-shot': 'Deux personnes partagent le cadre à parts à peu près égales.',
  'over-the-shoulder':
    'La caméra regarde par-dessus l’épaule d’une personne vers celle d’en face.',
  'point-of-view': 'Le cadre montre ce que voit un personnage.',
  'dutch-angle': 'L’horizon est incliné et les verticales penchent.',
  'high-angle-shot': 'La caméra regarde le sujet d’en haut.',
  'low-angle-shot': 'La caméra regarde le sujet d’en bas.',
  'worms-eye':
    'Un angle extrême depuis le sol, où dominent souvent le ciel ou le plafond.',
  'overhead-shot':
    'Un cadre à la verticale du sol, aussi appelé vue plongeante à 90 degrés.',
  'central-framing':
    'Le sujet est au centre exact, souvent entouré de symétrie.',
  'rule-of-thirds':
    'Les éléments clés sont placés aux croisements d’une grille de trois sur trois.',
  'leading-lines':
    'Bâtiments, routes ou rayons de lumière guident l’œil vers le sujet.',
  'negative-space': 'Une grande zone vide autour d’un petit sujet.',
  'frame-within-a-frame':
    'Portes, fenêtres, miroirs ou écrans forment un second cadre dans le plan.',
  'profile-shot':
    'Le sujet vu de côté, qui dessine le nez, le front et la posture.',
  'three-quarter-view':
    'Le visage ou le corps est tourné d’environ 45 degrés par rapport à la caméra.',
  'insert-shot':
    'Un plan rapproché et bref sur un objet ou un détail important.',
  cutaway: 'Un plan hors de l’action principale, qui fait le lien ou commente.',
  'hard-light':
    'Une source petite et nette, qui crée des ombres dures et des reflets vifs.',
  'soft-light':
    'Une source large et diffuse qui enveloppe le sujet et adoucit les ombres.',
  'high-key':
    'Une lumière claire et peu contrastée, aux ombres ouvertes et aux fonds pâles.',
  'low-key':
    'Une lumière sombre, presque sans débouchage, où l’image tend vers le noir.',
  'rembrandt-lighting':
    'Lumière principale à 45 degrés, qui laisse un triangle de lumière sur la joue dans l’ombre.',
  'butterfly-lighting':
    'Lumière principale centrée au-dessus de la caméra, avec une ombre en papillon sous le nez.',
  'split-lighting':
    'La lumière éclaire une moitié du visage, l’autre reste dans l’ombre.',
  'rim-light':
    'Un contre-jour qui souligne le contour du sujet d’un fin liseré de lumière.',
  backlight: 'La source principale est derrière le sujet, face à la caméra.',
  silhouette:
    'Le sujet est sombre sur un fond clair : seul son contour se lit.',
  practicals:
    'Lampes, néons ou écrans présents dans le décor et visibles à l’image.',
  'motivated-lighting':
    'Des projecteurs hors champ qui imitent une source visible, comme une fenêtre ou une enseigne.',
  'golden-hour':
    'Le soleil bas et chaud, juste après l’aube ou avant le coucher.',
  'blue-hour':
    'La lumière froide et égale du ciel, juste avant l’aube ou après le coucher du soleil.',
  overcast:
    'Une lumière du jour filtrée par les nuages, douce comme une boîte à lumière géante.',
  spotlight:
    'Un cône de lumière concentré qui isole le sujet d’un décor plus sombre.',
  chiaroscuro:
    'Un contraste digne d’un tableau, entre quelques zones éclairées et des ombres profondes.',
  'bounce-fill':
    'Une lumière renvoyée par un mur, un panneau ou le plafond pour éclaircir les ombres.',
  haze: 'Une brume légère qui rend les rayons visibles et adoucit les lointains.',
  halation:
    'Les hautes lumières rayonnent et débordent, comme sur de la pellicule.',
  'neon-practicals':
    'Des enseignes néon ou LED colorées qui éclairent la scène et teintent le décor.',
  'window-light': 'Une seule grande ouverture éclaire le sujet de côté.',
  'top-light':
    'Une source juste au-dessus, qui éclaire les épaules et plonge les yeux dans l’ombre.',
  underlighting:
    'Une source placée sous le visage, à l’inverse de la lumière naturelle.',
  'volumetric-light':
    'Des rayons visibles à travers la brume, la poussière ou la fumée.',
  'match-cut':
    'Deux plans s’enchaînent parce qu’une forme, un mouvement ou une idée se poursuit.',
  'jump-cut':
    'Une coupe dans le même cadre, qui saute dans le temps et fait sursauter le sujet.',
  'smash-cut':
    'Une coupe abrupte entre deux plans d’énergie ou de volume opposés.',
  'crash-cut': 'Une coupe violente, utilisée comme un coup rythmique.',
  'cross-dissolve':
    'Une image apparaît pendant que l’autre disparaît en fondu.',
  'fade-to-black': 'L’image s’éteint jusqu’au noir et clôt un chapitre.',
  'fade-from-black': 'L’image naît peu à peu du noir.',
  'whip-pan-transition':
    'Le flou d’un panoramique filé sert de raccord avec le suivant.',
  'l-cut': 'L’image change alors que le son du plan précédent continue.',
  'j-cut': 'Le son du plan suivant arrive avant son image.',
  montage: 'Une suite de plans courts qui condense un processus ou une idée.',
  'parallel-action':
    'Plusieurs actions alternées qui semblent se dérouler en même temps.',
  'cross-cut':
    'Des plans de deux scènes alternent pour comparer ou créer du suspense.',
  'freeze-frame': 'Le mouvement s’arrête sur une image fixe.',
  iris: 'Un cache circulaire se ferme ou s’ouvre sur un point d’intérêt.',
  wipe: 'Un bord mobile remplace un plan par un autre.',
  'cut-on-action': 'La coupe tombe pendant un geste continu, qui la masque.',
  'axial-cut':
    'Une coupe dans l’axe de l’objectif, qui rapproche ou éloigne sans changer d’angle.',
  'smash-cut-to-silence':
    'Un plan bruyant ou agité coupe vers une image calme et silencieuse.',
  'match-on-motion':
    'La direction et la vitesse du mouvement se poursuivent après la coupe, dans un autre lieu.',
  'bullet-time':
    'Le temps semble figé pendant que la caméra tourne autour du sujet.',
  'double-exposure': 'Deux images occupent le même cadre, superposées.',
  'tilt-shift':
    'Une mise au point sélective qui donne souvent un effet de maquette.',
  thermal:
    'Une carte de chaleur en fausses couleurs au lieu de la lumière réfléchie.',
  'anamorphic-flare':
    'Des traînées horizontales venues d’une source vive, typiques des optiques anamorphiques.',
  'film-grain': 'Un grain visible sur l’image, comme sur de la pellicule.',
  'teal-and-orange-grade':
    'Les ombres tirent vers le bleu-vert, la peau et les lampes restent orangées.',
  'bleach-bypass': 'Un rendu désaturé et argenté, aux noirs très denses.',
  'lens-flare':
    'Des reflets dans l’objectif, dus à une source dans le cadre ou tout près.',
  bokeh: 'Des points lumineux flous, rendus en disques ou en polygones.',
  'shallow-depth-of-field':
    'Seul un plan très fin est net ; l’avant et l’arrière-plan sont flous.',
  'deep-focus': 'Le proche et le lointain sont nets en même temps.',
  'rack-focus': 'La mise au point passe d’un plan à un autre pendant la prise.',
  glitch:
    'Des déchirures numériques, des décalages de couleur et des défauts utilisés comme style.',
  vignette: 'Les coins s’assombrissent et ramènent le regard au centre.',
  'motion-blur': 'Ce qui bouge laisse une traînée floue, selon l’obturation.',
  'light-leak':
    'Des traînées et voiles colorés, comme si la lumière avait touché la pellicule.',
  infrared:
    'Le feuillage pâlit, le ciel s’assombrit et la peau prend un ton irréel.',
  'chromatic-aberration':
    'Les couleurs se décalent sur les bords très contrastés.',
  'split-diopter':
    'Une demi-lentille garde nettes deux distances dans le même cadre.',
  'day-for-night':
    'Une scène de jour, assombrie et refroidie pour simuler la nuit.',
  'front-light':
    'La lumière principale, proche de la caméra, éclaire le visage uniformément.',
  'side-light':
    'La lumière arrive à 90 degrés, sépare ombre et lumière et révèle la texture.',
  'three-quarter-light':
    'La lumière principale est à environ 45 degrés, un peu au-dessus des yeux.',
  'softbox-light':
    'Une grande source de studio diffuse, à la lumière douce et au reflet rectangulaire dans l’œil.',
  'ring-light':
    'Une lumière circulaire autour de l’objectif, qui éclaire uniformément et laisse un reflet en anneau.',
  catchlight:
    'Un petit reflet de la source dans les yeux, qui les rend vivants.',
  'tungsten-light':
    'Une lumière chaude et orangée d’environ 3200 K, issue de lampes à incandescence.',
  'daylight-balanced-light':
    'Une lumière blanche neutre d’environ 5600 K, comme le soleil de midi.',
  'open-shade':
    'Le sujet est à l’ombre, mais éclairé par une large portion de ciel.',
  'lighting-ratio':
    'Le rapport entre lumière principale et débouchage : 2:1 pour des ombres douces, 8:1 pour des ombres profondes.',
  'kicker-light':
    'Une lumière arrière de côté, qui accroche le bord de la joue, de la mâchoire ou de l’épaule.',
  'wide-angle-lens':
    'Une focale courte (environ 16 à 28 mm) qui montre beaucoup et étire les objets proches.',
  '35mm-lens':
    'Un léger grand-angle, qui montre le sujet et une partie du lieu avec peu de distorsion.',
  '50mm-lens': 'Une focale normale, proche de ce que voit l’œil.',
  '85mm-portrait-lens':
    'Un petit téléobjectif qui flatte les visages et adoucit l’arrière-plan.',
  'telephoto-compression':
    'Une longue focale (135 mm ou plus) qui écrase la profondeur et rapproche le lointain du sujet.',
  'macro-lens':
    'Un objectif qui met au point de très près et remplit le cadre de sujets minuscules.',
  'fisheye-lens':
    'Un ultra grand-angle à forte distorsion, avec un horizon courbé.',
  'anamorphic-lens':
    'Un objectif de cinéma qui comprime une image large : bokeh ovale, reflets horizontaux et rendu panoramique.',
  'wide-aperture':
    'Un petit nombre f (environ f/1.4 à f/2.8), qui laisse entrer beaucoup de lumière et réduit la zone nette.',
  'stopped-down-aperture':
    'Un grand nombre f (environ f/8 à f/16), qui garde presque toute la scène nette.',
  'vintage-lens':
    'Un objectif ancien, peu contrasté, aux coins doux, au bokeh tournant et aux reflets légers.',
  'diffusion-filter':
    'Un filtre qui fait rayonner les lumières et adoucit le contraste et les détails.',
  'warm-grade':
    'Les couleurs tirent vers l’ambre et l’orange, avec des blancs et une peau dorés.',
  'cool-grade':
    'Les couleurs tirent vers le bleu et le cyan, avec des blancs et des ombres froids.',
  'desaturated-palette':
    'Les couleurs se rapprochent du gris et paraissent éteintes.',
  'saturated-palette':
    'Les couleurs sont riches et fortes, proches de leur pleine intensité.',
  'lifted-blacks':
    'Les ombres remontent du noir pur vers un gris doux ou teinté.',
  'high-contrast-grade':
    'Des noirs profonds et des blancs vifs, avec des transitions marquées.',
  'low-contrast-grade':
    'Des tons plats, aux ombres douces et aux lumières délicates.',
  'split-toning':
    'Hautes lumières et ombres ont des teintes différentes, par exemple chaud sur froid.',
  'monochrome-palette':
    'L’image repose sur une seule teinte, à différentes luminosités.',
  'complementary-palette':
    'Deux couleurs opposées sur le cercle chromatique, comme le bleu et l’orange.',
  'analogous-palette':
    'Des couleurs voisines sur le cercle chromatique, comme le vert, le turquoise et le bleu.',
  'pastel-palette':
    'Des couleurs douces, claires et peu saturées, au rendu laiteux.',
  'earth-tones': 'Une palette de bruns, beiges, olive, rouille et crème.',
  'black-and-white':
    'Une image sans couleur, portée par les tons et la texture.',
  'print-film-look':
    'Un rendu de copie film 35 mm scannée : contraste doux, lumières délicates, peau naturelle et un peu de grain.',
  'film-noir':
    'Le style policier des années 1940 : ombres dures, rues mouillées, noir et blanc sombre et personnages ambigus.',
  'neo-noir':
    'Le noir moderne : mêmes ombres et doutes moraux, en couleur, avec une lumière nocturne saturée.',
  'classic-western':
    'Un drame de la frontière : vastes paysages, soleil dur, poussière et silhouettes solitaires.',
  'spaghetti-western':
    'Le western à l’italienne : très gros plans contre plans immenses, sueur, poussière et longues pauses tendues.',
  cyberpunk:
    'Une ville du futur proche : néons denses, pluie, écrans, câbles et technologie usée.',
  'gothic-horror':
    'Une horreur faite de vieilles pierres, de bougies, de brouillard et d’angoisse lente.',
  slasher:
    'L’horreur d’un tueur qui rôde : nuits, regards cachés et attaques soudaines.',
  'found-footage':
    'Une fiction présentée comme une vidéo amateur retrouvée : image tremblante, horodatage et faible lumière.',
  'cinema-verite':
    'Un style documentaire d’observation : lumière disponible, caméra à l’épaule et aucune mise en scène visible.',
  mockumentary:
    'Une comédie qui imite le documentaire : interviews, regards caméra et zooms brusques.',
  'romantic-comedy':
    'Un style chaleureux et lumineux, porté par le dialogue, avec une lumière flatteuse et des lieux habités.',
  'period-drama':
    'Un récit historique porté par des costumes et décors fidèles, à la lumière d’une fenêtre ou de bougies.',
  'road-movie':
    'Un récit de voyage : routes, intérieurs de voiture, motels et paysages changeants.',
  'heist-film':
    'Un style policier élégant : plan, gadgets, tâches réparties et montage précis.',
  'coming-of-age':
    'Un drame de jeunesse : lumière naturelle, petites villes et regard intime et nostalgique.',
  giallo:
    'Le thriller à l’italienne : lumières rouges, bleues et vertes saturées, silhouettes gantées et intérieurs ornés.',
  wuxia:
    'Des héros martiaux chinois : costumes flottants, combats aériens et paysages picturaux.',
  'social-realism':
    'Le quotidien de gens qui travaillent, dans des lieux réels, en lumière naturelle et avec une caméra discrète.',
  'fantasy-epic':
    'Un monde imaginaire à grande échelle : paysages immenses, armées, créatures et costumes d’apparat.',
  'music-video':
    'Un style centré sur la performance : looks audacieux, montage au rythme et peu d’intrigue.',
  'oil-painting':
    'Des couches de pigment aux coups de pinceau visibles, aux couleurs riches et aux bords fondus.',
  watercolor:
    'Des lavis transparents, avec la texture du papier, des auréoles et des bords doux.',
  impressionism:
    'Des touches courtes et visibles qui captent la lumière changeante plutôt que le détail.',
  expressionism:
    'Des formes déformées et des couleurs fortes, où l’émotion prime sur la réalité.',
  surrealism:
    'La logique du rêve : des choses ordinaires combinées ou agrandies de façon impossible.',
  'art-deco':
    'La géométrie des années 1920 et 1930 : symétrie, lignes dorées et formes en gradins.',
  'art-nouveau':
    'Des lignes végétales souples, des bordures ornées et des aplats sourds, vers 1900.',
  bauhaus:
    'Un design moderne et fonctionnel : couleurs primaires, grilles et formes géométriques simples.',
  'pop-art':
    'Des contours épais, des aplats vifs, des points de trame et des objets de consommation courante.',
  minimalism: 'Peu d’éléments, beaucoup d’espace vide et une palette sobre.',
  brutalism:
    'Du béton brut, des blocs massifs et une structure apparente, ou la même rudesse en graphisme.',
  'ukiyo-e':
    'L’estampe japonaise sur bois : aplats, contours nets et vagues ou ciels à motifs.',
  'cel-shading':
    'Des formes ombrées par paliers, avec des contours sombres, comme un dessin animé.',
  claymation:
    'L’animation image par image de figurines en pâte, avec empreintes et mouvements un peu irréguliers.',
  'pixel-art':
    'Des images faites de pixels carrés visibles et d’une palette limitée.',
  'low-poly':
    'Des formes 3D composées de quelques facettes plates et visibles.',
  'isometric-illustration':
    'Des objets vus de haut en biais, aux lignes parallèles, sans effet de perspective.',
  'line-art': 'Un dessin au trait, avec peu ou pas d’ombres.',
  vaporwave:
    'Un collage rose pastel et cyan de statues, de grilles et d’images de synthèse anciennes.',
  photorealism:
    'Une image conçue pour ressembler à une vraie photo, avec texture et lumière naturelles.',
  'flat-design':
    'Des formes simples et des couleurs unies, sans profondeur, texture ni ombre réaliste.',
  collage:
    'Des images découpées, du papier et des lettres superposés en une composition.',
  'editorial-photography':
    'Des images de magazine qui racontent une histoire par le stylisme, le lieu et une lumière soignée.',
  risograph:
    'Une impression granuleuse en tons directs, avec un léger décalage et des encres superposées.',
};
