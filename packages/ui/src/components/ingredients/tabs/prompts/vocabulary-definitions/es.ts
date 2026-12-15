export const definitions: Readonly<Record<string, string>> = {
  'dolly-in':
    'La cámara avanza físicamente hacia el sujeto sin cambiar la distancia focal.',
  'dolly-out':
    'La cámara se aleja físicamente del sujeto sin cambiar el objetivo.',
  'push-in':
    'Un avance corto y deliberado hacia el sujeto que termina en un encuadre más cerrado.',
  'pull-out':
    'Un retroceso corto que abre el encuadre y vuelve a mostrar el entorno.',
  'trucking-left':
    'La cámara se desplaza lateralmente a la izquierda, en paralelo a la acción, sin girar.',
  'trucking-right':
    'La cámara se desplaza lateralmente a la derecha, en paralelo a la acción, sin girar.',
  'pedestal-up': 'La cámara sube en vertical y se mantiene nivelada.',
  'pedestal-down': 'La cámara baja en vertical y se mantiene nivelada.',
  pan: 'La cámara gira en horizontal desde un punto fijo.',
  tilt: 'La cámara gira en vertical desde un punto fijo.',
  'whip-pan':
    'Un giro tan rápido que la imagen se convierte en un barrido borroso.',
  'arc-shot':
    'La cámara recorre una curva alrededor del sujeto, normalmente a distancia constante.',
  orbit: 'Un recorrido continuo de unos 360 grados alrededor del sujeto.',
  'crane-shot':
    'La cámara va en una grúa y hace un gran recorrido vertical y horizontal.',
  'jib-sweep':
    'Un movimiento de brazo más corto que traza un arco sobre un set pequeño.',
  'steadicam-follow':
    'Una cámara estabilizada que, llevada a pie, flota detrás, al lado o delante del sujeto.',
  'tracking-shot':
    'La cámara se mueve con el sujeto, a la misma velocidad y en la misma dirección.',
  handheld:
    'La cámara se sostiene en la mano y deja ver un leve temblor humano.',
  'locked-off':
    'La cámara está fija en un trípode, sin giros ni desplazamientos.',
  roll: 'La cámara gira sobre el eje del objetivo y el horizonte se inclina.',
  'fpv-drone':
    'Un vuelo de dron en primera persona que pasa rápido por espacios estrechos.',
  snorricam:
    'Una cámara sujeta al cuerpo: la persona queda fija y el mundo se mueve detrás.',
  'speed-ramp':
    'La velocidad cambia en mitad del plano, por ejemplo de tiempo real a cámara lenta.',
  'slow-motion': 'La acción se ve mucho más lenta que en tiempo real.',
  'time-lapse':
    'Fotogramas tomados a intervalos largos, de modo que las horas pasan en segundos.',
  'dolly-zoom':
    'La cámara se mueve mientras el zoom va en sentido contrario: el fondo se deforma y el sujeto no cambia.',
  'extreme-close-up':
    'Un solo detalle llena el encuadre: un ojo, una boca, un anillo.',
  'close-up':
    'Cabeza y hombros, o un objeto lo bastante grande para ver emoción o textura.',
  'medium-close-up': 'Encuadre desde el pecho, con la cara y algo de gesto.',
  'medium-shot':
    'Encuadre desde la cintura que equilibra lenguaje corporal y entorno.',
  'cowboy-shot':
    'Encuadre desde medio muslo, pensado en su origen para que se viera la pistolera.',
  'full-shot':
    'El cuerpo entero, de la cabeza a los pies, con algo de aire arriba y abajo.',
  'wide-shot':
    'El sujeto se ve lo bastante pequeño para que el lugar comparta el encuadre.',
  'extreme-wide-shot':
    'Un encuadre de paisaje donde las figuras son diminutas o no aparecen.',
  'ultra-wide':
    'Una distancia focal muy corta que estira el espacio y exagera lo cercano.',
  'two-shot': 'Dos personas comparten el encuadre con un peso parecido.',
  'over-the-shoulder':
    'La cámara mira por encima del hombro de una persona hacia la que tiene enfrente.',
  'point-of-view': 'El encuadre muestra lo que ve un personaje.',
  'dutch-angle':
    'El horizonte está inclinado y las verticales se ven torcidas.',
  'high-angle-shot': 'La cámara mira al sujeto desde arriba.',
  'low-angle-shot': 'La cámara mira al sujeto desde abajo.',
  'worms-eye':
    'Un ángulo extremo desde el suelo, donde suele dominar el cielo o el techo.',
  'overhead-shot':
    'Un encuadre cenital, en vertical sobre el suelo, también llamado a vista de pájaro.',
  'central-framing':
    'El sujeto está en el centro exacto, a menudo con simetría alrededor.',
  'rule-of-thirds':
    'Los elementos clave se colocan en los cruces de una cuadrícula de tres por tres.',
  'leading-lines':
    'Arquitectura, caminos o haces de luz guían la mirada hacia el sujeto.',
  'negative-space': 'Una gran zona vacía alrededor de un sujeto pequeño.',
  'frame-within-a-frame':
    'Puertas, ventanas, espejos o pantallas crean un segundo encuadre dentro del plano.',
  'profile-shot':
    'El sujeto visto de lado, con el contorno de nariz, frente y postura.',
  'three-quarter-view':
    'La cara o el cuerpo está girado unos 45 grados respecto a la cámara.',
  'insert-shot': 'Un plano breve y cercano de un objeto o detalle importante.',
  cutaway:
    'Un plano ajeno a la acción principal que sirve de puente o comentario.',
  'hard-light':
    'Una fuente pequeña y nítida que crea sombras duras y brillos marcados.',
  'soft-light':
    'Una fuente grande y difusa que envuelve al sujeto y suaviza las sombras.',
  'high-key':
    'Una luz clara y de bajo contraste, con sombras abiertas y fondos pálidos.',
  'low-key':
    'Una luz oscura, sin apenas relleno, en la que casi todo cae hacia el negro.',
  'rembrandt-lighting':
    'Luz principal a 45 grados que deja un triángulo de luz en la mejilla en sombra.',
  'butterfly-lighting':
    'Luz principal centrada sobre la cámara, con una sombra en forma de mariposa bajo la nariz.',
  'split-lighting':
    'La luz ilumina media cara y la otra mitad queda en sombra.',
  'rim-light':
    'Un contraluz que dibuja el borde del sujeto con una línea fina de luz.',
  backlight: 'La fuente principal está detrás del sujeto, hacia la cámara.',
  silhouette:
    'El sujeto queda oscuro sobre un fondo claro y solo se lee su contorno.',
  practicals:
    'Lámparas, neones o pantallas que están en el set y se ven en el plano.',
  'motivated-lighting':
    'Focos fuera de cuadro que imitan una fuente visible, como una ventana o un letrero.',
  'golden-hour':
    'El sol bajo y cálido justo después del amanecer o antes del atardecer.',
  'blue-hour':
    'La luz fría y uniforme del cielo justo antes del amanecer o después del atardecer.',
  overcast:
    'Luz de día filtrada por nubes, suave como la de una caja de luz gigante.',
  spotlight:
    'Un cono de luz concentrado que aísla al sujeto de un entorno más oscuro.',
  chiaroscuro:
    'Contraste pictórico entre unas pocas zonas iluminadas y sombras profundas.',
  'bounce-fill':
    'Luz rebotada en una pared, un cartón o el techo para aclarar las sombras.',
  haze: 'Una bruma en el aire que hace visibles los haces y suaviza el fondo.',
  halation:
    'Las luces altas brillan y se desbordan, como en la película fotográfica.',
  'neon-practicals':
    'Letreros de neón o LED de color que iluminan la escena y tiñen el set.',
  'window-light': 'Una única ventana grande ilumina al sujeto desde un lado.',
  'top-light':
    'Una fuente justo encima que ilumina los hombros y deja los ojos en sombra.',
  underlighting:
    'Una fuente por debajo de la cara que invierte la luz natural habitual.',
  'volumetric-light': 'Haces de luz visibles entre bruma, polvo o humo.',
  'match-cut':
    'Dos planos se unen porque la forma, el movimiento o la idea continúa tras el corte.',
  'jump-cut':
    'Un corte dentro del mismo encuadre que salta en el tiempo y hace brincar al sujeto.',
  'smash-cut':
    'Una unión brusca entre dos planos de energía o volumen opuestos.',
  'crash-cut': 'Un corte violento que funciona como un golpe de ritmo.',
  'cross-dissolve': 'Una imagen aparece mientras la otra se desvanece.',
  'fade-to-black': 'La imagen se funde a negro y cierra un capítulo.',
  'fade-from-black': 'La imagen surge poco a poco desde el negro.',
  'whip-pan-transition':
    'El barrido borroso de un giro rápido sirve de unión con el siguiente.',
  'l-cut': 'La imagen cambia mientras sigue el audio del plano anterior.',
  'j-cut': 'El audio del siguiente plano llega antes que su imagen.',
  montage: 'Una secuencia de planos cortos que condensa un proceso o una idea.',
  'parallel-action':
    'Dos o más acciones se alternan para que parezcan simultáneas.',
  'cross-cut':
    'Planos de dos escenas se alternan para comparar o crear suspense.',
  'freeze-frame': 'El movimiento se detiene en una imagen fija.',
  iris: 'Una máscara circular se cierra o se abre sobre un punto de interés.',
  wipe: 'Un borde en movimiento sustituye un plano por otro.',
  'cut-on-action':
    'El corte ocurre durante un gesto continuo, que lo disimula.',
  'axial-cut':
    'Un corte sobre el eje del objetivo que acerca o aleja sin cambiar de ángulo.',
  'smash-cut-to-silence':
    'Un plano ruidoso o agitado corta a una imagen quieta y silenciosa.',
  'match-on-motion':
    'La dirección y la velocidad del movimiento siguen tras el corte en otro espacio.',
  'bullet-time':
    'El tiempo parece detenido mientras la cámara sigue rodeando al sujeto.',
  'double-exposure': 'Dos imágenes ocupan el mismo encuadre, superpuestas.',
  'tilt-shift': 'Enfoque selectivo que suele dar aspecto de miniatura.',
  thermal: 'Un mapa de calor en falsos colores en lugar de luz reflejada.',
  'anamorphic-flare':
    'Destellos horizontales de una fuente brillante, típicos de los objetivos anamórficos.',
  'film-grain': 'Grano visible sobre la imagen, como en la película analógica.',
  'teal-and-orange-grade':
    'Las sombras tiran a verde azulado y la piel y las lámparas a naranja.',
  'bleach-bypass': 'Un aspecto desaturado y plateado, con negros muy densos.',
  'lens-flare':
    'Reflejos dentro del objetivo por una luz en el encuadre o cerca de él.',
  bokeh: 'Luces desenfocadas que se ven como discos o polígonos.',
  'shallow-depth-of-field':
    'Solo un plano fino está nítido; el resto se desenfoca enseguida.',
  'deep-focus': 'Lo cercano y lo lejano están nítidos a la vez.',
  'rack-focus': 'El foco pasa de un plano a otro durante la toma.',
  glitch:
    'Cortes digitales, canales desplazados y errores de compresión usados como estilo.',
  vignette: 'Las esquinas se oscurecen y llevan la atención al centro.',
  'motion-blur': 'Lo que se mueve deja un rastro borroso, según la obturación.',
  'light-leak':
    'Franjas y velos de color que invaden la imagen, como si entrara luz en la película.',
  infrared:
    'El follaje se vuelve pálido, el cielo oscuro y la piel adquiere un tono irreal.',
  'chromatic-aberration':
    'Los canales de color se separan en los bordes de mucho contraste.',
  'split-diopter':
    'Media lente adicional mantiene nítidas dos distancias a la vez.',
  'day-for-night':
    'Se rueda de día, con menos exposición y tono frío, para que parezca de noche.',
  'front-light':
    'La luz principal está cerca de la cámara e ilumina la cara de forma uniforme.',
  'side-light':
    'La luz llega a 90 grados, separa luz y sombra y resalta la textura.',
  'three-quarter-light':
    'La luz principal está a unos 45 grados y algo por encima de los ojos.',
  'softbox-light':
    'Una fuente de estudio grande y difusa, con luz suave y un reflejo rectangular en los ojos.',
  'ring-light':
    'Una luz circular alrededor del objetivo que ilumina por igual y deja un reflejo en forma de anillo.',
  catchlight: 'Un pequeño reflejo de la luz en los ojos que les da vida.',
  'tungsten-light':
    'Luz cálida y anaranjada de unos 3200 K, de bombillas incandescentes.',
  'daylight-balanced-light':
    'Luz blanca neutra de unos 5600 K, como el sol del mediodía.',
  'open-shade':
    'El sujeto está a la sombra, pero lo ilumina una gran zona de cielo abierto.',
  'lighting-ratio':
    'La relación entre luz principal y relleno: 2:1 para sombras suaves, 8:1 para profundas.',
  'kicker-light':
    'Una luz lateral trasera que roza el borde de la mejilla, la mandíbula o el hombro.',
  'wide-angle-lens':
    'Una distancia focal corta (unos 16 a 28 mm) que abarca mucho y estira lo cercano.',
  '35mm-lens':
    'Un angular moderado que muestra al sujeto y parte del lugar, con poca distorsión.',
  '50mm-lens': 'Una distancia focal normal, parecida a lo que ve el ojo.',
  '85mm-portrait-lens':
    'Un teleobjetivo corto que favorece los rostros y suaviza el fondo.',
  'telephoto-compression':
    'Un objetivo largo (135 mm o más) que aplana la profundidad y acerca lo lejano al sujeto.',
  'macro-lens':
    'Un objetivo que enfoca muy de cerca y llena el encuadre con sujetos diminutos.',
  'fisheye-lens':
    'Un ultra gran angular con mucha distorsión de barril y el horizonte curvado.',
  'anamorphic-lens':
    'Un objetivo de cine que comprime una imagen ancha: bokeh ovalado, destellos horizontales y aire panorámico.',
  'wide-aperture':
    'Un número f bajo (unos f/1.4 a f/2.8): entra mucha luz y el plano nítido es fino.',
  'stopped-down-aperture':
    'Un número f alto (unos f/8 a f/16) que mantiene nítida casi toda la escena.',
  'vintage-lens':
    'Un objetivo antiguo con poco contraste, esquinas suaves, bokeh en remolino y destellos leves.',
  'diffusion-filter':
    'Un filtro que expande las luces y suaviza el contraste y el detalle fino.',
  'warm-grade':
    'Los colores tiran a ámbar y naranja, con blancos y pieles dorados.',
  'cool-grade': 'Los colores tiran a azul y cian, con blancos y sombras fríos.',
  'desaturated-palette': 'Los colores se acercan al gris y se ven apagados.',
  'saturated-palette':
    'Los colores son ricos e intensos, cerca de su máxima fuerza.',
  'lifted-blacks':
    'Las sombras suben del negro puro a un gris suave o un tono de color.',
  'high-contrast-grade':
    'Negros profundos y blancos brillantes, con transiciones marcadas.',
  'low-contrast-grade': 'Tonos planos, con sombras suaves y luces delicadas.',
  'split-toning':
    'Luces y sombras llevan tintes distintos, por ejemplo cálido sobre frío.',
  'monochrome-palette':
    'La imagen usa un solo tono con distintos niveles de brillo.',
  'complementary-palette':
    'Dos colores opuestos en el círculo cromático, como azul y naranja.',
  'analogous-palette':
    'Colores vecinos en el círculo cromático, como verde, turquesa y azul.',
  'pastel-palette':
    'Colores suaves, claros y poco saturados, con acabado lechoso.',
  'earth-tones': 'Una paleta de marrones, beiges, oliva, óxido y crema.',
  'black-and-white':
    'Una imagen sin color, sostenida por el tono y la textura.',
  'print-film-look':
    'Color como de copia de cine de 35 mm escaneada: contraste suave, luces delicadas, piel natural y algo de grano.',
  'film-noir':
    'Estilo criminal de los años 40: sombras duras, calles mojadas, blanco y negro oscuro y personajes ambiguos.',
  'neo-noir':
    'Noir moderno: las mismas sombras y dudas morales, en color y con luz nocturna saturada.',
  'classic-western':
    'Drama de frontera con paisajes amplios, sol duro, polvo y figuras solitarias.',
  'spaghetti-western':
    'Wéstern a la italiana: primerísimos planos frente a grandes paisajes, sudor, polvo y pausas tensas.',
  cyberpunk:
    'Ciudad de un futuro cercano: neón denso, lluvia, pantallas, cables y tecnología gastada.',
  'gothic-horror':
    'Terror de arquitectura antigua, velas, niebla y un miedo lento.',
  slasher:
    'Terror sobre un asesino que acecha, con noches, miradas ocultas y ataques repentinos.',
  'found-footage':
    'Ficción presentada como vídeo aficionado encontrado: temblor, marcas de tiempo y mala luz.',
  'cinema-verite':
    'Estilo documental de observación: luz disponible, cámara en mano y nada que parezca montado.',
  mockumentary:
    'Comedia que imita un documental, con entrevistas, miradas a cámara y zooms rápidos.',
  'romantic-comedy':
    'Estilo cálido y luminoso, guiado por el diálogo, con luz favorecedora y lugares vividos.',
  'period-drama':
    'Relato histórico con vestuario y decorados fieles, y luz de ventana o de vela.',
  'road-movie':
    'Una historia de viaje con carreteras, interiores de coche, moteles y paisajes cambiantes.',
  'heist-film':
    'Estilo criminal elegante: planes, aparatos, tareas repartidas y montaje preciso.',
  'coming-of-age':
    'Drama juvenil con luz natural, lugares de pueblo y una mirada personal y nostálgica.',
  giallo:
    'Thriller a la italiana con luz roja, azul y verde saturada, figuras con guantes e interiores recargados.',
  wuxia:
    'Héroes marciales chinos con trajes vaporosos, vuelos con cables y paisajes pictóricos.',
  'social-realism':
    'Vidas trabajadoras cotidianas en lugares reales, con luz natural y cámara contenida.',
  'fantasy-epic':
    'Un mundo inventado a gran escala, con paisajes inmensos, ejércitos, criaturas y trajes ceremoniales.',
  'music-video':
    'Estilo centrado en la actuación, con looks atrevidos, cortes al ritmo y poca trama.',
  'oil-painting':
    'Pigmento en capas con pinceladas visibles, color rico y bordes fundidos.',
  watercolor:
    'Aguadas transparentes con textura de papel, manchas y bordes suaves.',
  impressionism:
    'Pinceladas cortas y visibles que captan la luz cambiante en vez del detalle.',
  expressionism:
    'Formas distorsionadas y color intenso que anteponen la emoción a la realidad.',
  surrealism:
    'Lógica de sueño: cosas corrientes combinadas o escaladas de forma imposible.',
  'art-deco':
    'Geometría de los años 20 y 30: simetría, líneas doradas y formas escalonadas.',
  'art-nouveau':
    'Líneas vegetales fluidas, marcos ornamentales y color plano y apagado, de hacia 1900.',
  bauhaus:
    'Diseño moderno y funcional con colores primarios, retículas y formas geométricas simples.',
  'pop-art':
    'Contornos gruesos, color plano y vivo, puntos de trama y objetos de consumo cotidiano.',
  minimalism: 'Pocos elementos, mucho espacio vacío y una paleta contenida.',
  brutalism:
    'Hormigón visto, bloques pesados y estructura a la vista, o esa misma crudeza en lo gráfico.',
  'ukiyo-e':
    'Grabado japonés en madera con color plano, contornos firmes y olas o cielos con patrones.',
  'cel-shading':
    'Formas sombreadas en escalones planos con contornos oscuros, como la animación a mano.',
  claymation:
    'Animación fotograma a fotograma con figuras de plastilina, huellas y movimiento algo irregular.',
  'pixel-art':
    'Imágenes hechas de píxeles cuadrados visibles y una paleta limitada.',
  'low-poly': 'Formas 3D hechas con pocas caras planas y visibles.',
  'isometric-illustration':
    'Objetos dibujados desde un ángulo elevado, con líneas paralelas y sin perspectiva.',
  'line-art': 'Dibujo hecho con líneas de contorno y poca o ninguna sombra.',
  vaporwave:
    'Collage en rosa y cian pastel con estatuas, cuadrículas y gráficos de ordenador antiguos.',
  photorealism:
    'Una imagen hecha para parecer una foto real, con textura y luz naturales.',
  'flat-design':
    'Formas simples y colores sólidos, sin profundidad, textura ni sombras realistas.',
  collage:
    'Recortes de imágenes, papel y letras superpuestos en una composición.',
  'editorial-photography':
    'Imágenes de revista que cuentan una historia con estilismo, lugar y luz cuidada.',
  risograph:
    'Impresión granulada con tintas directas, leve desajuste y colores superpuestos.',
};
