export const definitions: Readonly<Record<string, string>> = {
  'dolly-in':
    'Die Kamera fährt auf das Motiv zu, die Brennweite bleibt gleich.',
  'dolly-out': 'Die Kamera fährt vom Motiv weg, das Objektiv bleibt gleich.',
  'push-in':
    'Eine kurze, gezielte Fahrt auf das Motiv zu, die in einem engeren Bild endet.',
  'pull-out':
    'Eine kurze Rückwärtsfahrt, die das Bild öffnet und die Umgebung zeigt.',
  'trucking-left':
    'Die Kamera fährt seitlich nach links, parallel zur Handlung, ohne zu schwenken.',
  'trucking-right':
    'Die Kamera fährt seitlich nach rechts, parallel zur Handlung, ohne zu schwenken.',
  'pedestal-up': 'Die Kamera hebt sich senkrecht und bleibt dabei waagerecht.',
  'pedestal-down':
    'Die Kamera senkt sich senkrecht und bleibt dabei waagerecht.',
  pan: 'Die Kamera schwenkt von einem festen Punkt aus horizontal.',
  tilt: 'Die Kamera neigt sich von einem festen Punkt aus nach oben oder unten.',
  'whip-pan': 'Ein so schneller Schwenk, dass das Bild zu Streifen verwischt.',
  'arc-shot':
    'Die Kamera fährt in einem Bogen um das Motiv, meist in gleichem Abstand.',
  orbit: 'Eine durchgehende Kreisfahrt von etwa 360 Grad um das Motiv.',
  'crane-shot': 'Die Kamera bewegt sich an einem Kran weit in Höhe und Breite.',
  'jib-sweep':
    'Eine kürzere Bewegung am Kamerakran, die in einem Bogen über ein kleines Set zieht.',
  'steadicam-follow':
    'Eine stabilisierte Kamera, die zu Fuß geführt wird und hinter, neben oder vor dem Motiv schwebt.',
  'tracking-shot':
    'Die Kamera bewegt sich mit dem Motiv, im gleichen Tempo und in gleicher Richtung.',
  handheld:
    'Die Kamera wird in der Hand gehalten und wackelt leicht, wie ein Mensch sich bewegt.',
  'locked-off':
    'Die Kamera steht fest auf einem Stativ, ohne Schwenk, Neigung oder Fahrt.',
  roll: 'Die Kamera dreht sich um die Objektivachse, sodass der Horizont kippt.',
  'fpv-drone':
    'Ein Drohnenflug aus der Ich-Perspektive, schnell und eng an Hindernissen vorbei.',
  snorricam:
    'Eine am Körper befestigte Kamera: Die Person bleibt fest im Bild, die Welt bewegt sich dahinter.',
  'speed-ramp':
    'Das Abspieltempo ändert sich mitten in der Einstellung, etwa von Echtzeit zu Zeitlupe.',
  'slow-motion': 'Die Bewegung läuft deutlich langsamer als in Echtzeit.',
  'time-lapse':
    'Bilder in großen Abständen aufgenommen, sodass Stunden zu Sekunden werden.',
  'dolly-zoom':
    'Die Kamera fährt, während das Objektiv gegenläufig zoomt. Der Hintergrund verzerrt sich, das Motiv bleibt gleich groß.',
  'extreme-close-up':
    'Ein einziges Detail füllt das Bild, etwa ein Auge, ein Mund oder ein Ring.',
  'close-up':
    'Kopf und Schultern oder ein Objekt, groß genug für Gefühl oder Textur.',
  'medium-close-up': 'Ausschnitt ab der Brust, mit Gesicht und etwas Gestik.',
  'medium-shot':
    'Ausschnitt ab der Taille, der Körpersprache und Umgebung zeigt.',
  'cowboy-shot':
    'Ausschnitt ab Mitte Oberschenkel, früher so gewählt, damit das Holster im Bild bleibt.',
  'full-shot':
    'Der ganze Körper von Kopf bis Fuß, mit etwas Platz oben und unten.',
  'wide-shot': 'Das Motiv ist klein genug, dass auch der Ort das Bild prägt.',
  'extreme-wide-shot':
    'Ein Landschaftsbild, in dem Menschen winzig sind oder fehlen.',
  'ultra-wide':
    'Eine sehr kurze Brennweite, die den Raum dehnt und nahe Dinge übergroß zeigt.',
  'two-shot': 'Zwei Personen teilen sich das Bild etwa gleichwertig.',
  'over-the-shoulder':
    'Die Kamera blickt über die Schulter einer Person auf ihr Gegenüber.',
  'point-of-view': 'Das Bild zeigt genau, was eine Figur sieht.',
  'dutch-angle': 'Der Horizont ist gekippt, senkrechte Linien stehen schräg.',
  'high-angle-shot': 'Die Kamera blickt von oben auf das Motiv herab.',
  'low-angle-shot': 'Die Kamera blickt von unten zum Motiv hinauf.',
  'worms-eye':
    'Ein extremer Blick vom Boden nach oben, oft mit viel Himmel oder Decke.',
  'overhead-shot':
    'Ein Blick senkrecht von oben, auch Vogelperspektive genannt.',
  'central-framing':
    'Das Motiv sitzt genau in der Bildmitte, oft symmetrisch umrahmt.',
  'rule-of-thirds':
    'Wichtige Bildteile liegen auf den Schnittpunkten eines Drei-mal-drei-Rasters.',
  'leading-lines':
    'Gebäude, Straßen oder Lichtstrahlen führen den Blick zum Motiv.',
  'negative-space': 'Viel leere Fläche um ein kleines Motiv.',
  'frame-within-a-frame':
    'Türen, Fenster, Spiegel oder Bildschirme bilden ein zweites Bild im Bild.',
  'profile-shot':
    'Das Motiv von der Seite, mit klarer Linie von Nase, Stirn und Haltung.',
  'three-quarter-view':
    'Gesicht oder Körper sind etwa 45 Grad von der Kamera weggedreht.',
  'insert-shot':
    'Eine kurze Nahaufnahme eines wichtigen Gegenstands oder Details.',
  cutaway:
    'Eine Einstellung abseits der Haupthandlung, die überbrückt oder kommentiert.',
  'hard-light':
    'Eine kleine, scharfe Lichtquelle mit harten Schatten und Glanzpunkten.',
  'soft-light':
    'Eine große, gestreute Lichtquelle, die das Motiv umhüllt und Schatten weich macht.',
  'high-key':
    'Helles Licht mit wenig Kontrast, offenen Schatten und hellem Hintergrund.',
  'low-key':
    'Dunkles Licht mit wenig Aufhellung, fast das ganze Bild fällt ins Schwarz.',
  'rembrandt-lighting':
    'Hauptlicht aus 45 Grad, das ein Lichtdreieck auf der Schattenwange lässt.',
  'butterfly-lighting':
    'Hauptlicht mittig über der Kamera, mit schmetterlingsförmigem Schatten unter der Nase.',
  'split-lighting':
    'Das Licht trifft eine Gesichtshälfte, die andere liegt im Schatten.',
  'rim-light':
    'Gegenlicht, das die Kontur des Motivs mit einer dünnen Lichtkante nachzeichnet.',
  backlight:
    'Die Hauptlichtquelle steht hinter dem Motiv und zeigt zur Kamera.',
  silhouette:
    'Das Motiv ist dunkel vor hellem Hintergrund, nur der Umriss ist zu sehen.',
  practicals:
    'Lampen, Neon oder Bildschirme, die im Set stehen und im Bild zu sehen sind.',
  'motivated-lighting':
    'Licht außerhalb des Bildes, das wie eine sichtbare Quelle wirkt, etwa ein Fenster.',
  'golden-hour':
    'Die tiefe, warme Sonne kurz nach Sonnenaufgang oder vor Sonnenuntergang.',
  'blue-hour':
    'Das kühle, gleichmäßige Himmelslicht kurz vor Sonnenaufgang oder nach Sonnenuntergang.',
  overcast: 'Tageslicht durch Wolken, weich wie aus einer riesigen Softbox.',
  spotlight: 'Ein gebündelter Lichtkegel, der ein Motiv aus dem Dunkel hebt.',
  chiaroscuro:
    'Starker Kontrast wie in der Malerei: wenige helle Flächen in tiefem Schatten.',
  'bounce-fill':
    'Licht, das von Wand, Karton oder Decke zurückgeworfen wird und Schatten aufhellt.',
  haze: 'Feiner Dunst, der Lichtstrahlen sichtbar macht und die Ferne weicher zeichnet.',
  halation: 'Helle Stellen leuchten und laufen aus, wie auf Filmmaterial.',
  'neon-practicals':
    'Farbige Neon- oder LED-Schilder, die die Szene beleuchten und einfärben.',
  'window-light':
    'Ein einzelnes großes Fenster beleuchtet das Motiv von der Seite.',
  'top-light':
    'Licht direkt von oben, hell auf den Schultern, mit Schatten über den Augen.',
  underlighting:
    'Licht von unten auf das Gesicht, umgekehrt zum gewohnten Tageslicht.',
  'volumetric-light': 'Sichtbare Lichtstrahlen in Dunst, Staub oder Rauch.',
  'match-cut':
    'Zwei Einstellungen sind verbunden, weil Form, Bewegung oder Idee weitergeht.',
  'jump-cut':
    'Ein Schnitt in derselben Einstellung, der Zeit überspringt, sodass das Motiv springt.',
  'smash-cut':
    'Ein abrupter Schnitt zwischen zwei völlig gegensätzlichen Einstellungen.',
  'crash-cut': 'Ein heftiger Schnitt, der wie ein rhythmischer Schlag wirkt.',
  'cross-dissolve': 'Ein Bild blendet ein, während das andere ausblendet.',
  'fade-to-black': 'Das Bild blendet ins Schwarz und schließt ein Kapitel ab.',
  'fade-from-black': 'Das Bild entsteht langsam aus dem Schwarz.',
  'whip-pan-transition':
    'Die Unschärfe eines Reißschwenks verbindet ihn mit dem nächsten.',
  'l-cut':
    'Das Bild wechselt, während der Ton der vorigen Einstellung weiterläuft.',
  'j-cut': 'Der Ton der nächsten Einstellung beginnt vor ihrem Bild.',
  montage:
    'Eine gestaltete Folge kurzer Einstellungen, die einen Ablauf verdichtet.',
  'parallel-action':
    'Mehrere Handlungen werden abwechselnd gezeigt und wirken gleichzeitig.',
  'cross-cut':
    'Einstellungen aus zwei Szenen wechseln sich ab, für Vergleich oder Spannung.',
  'freeze-frame': 'Die Bewegung hält an und bleibt als Standbild stehen.',
  iris: 'Eine runde Blende schließt oder öffnet sich um einen Punkt.',
  wipe: 'Eine wandernde Kante ersetzt eine Einstellung durch die nächste.',
  'cut-on-action':
    'Der Schnitt liegt in einer laufenden Bewegung, die ihn verdeckt.',
  'axial-cut':
    'Ein Schnitt entlang der Objektivachse, näher oder weiter weg, im selben Winkel.',
  'smash-cut-to-silence':
    'Eine laute oder unruhige Einstellung schneidet auf ein stilles, ruhiges Bild.',
  'match-on-motion':
    'Richtung und Tempo einer Bewegung laufen über den Schnitt in einen neuen Raum weiter.',
  'bullet-time':
    'Die Zeit steht fast still, während die Kamera um das Motiv fährt.',
  'double-exposure': 'Zwei Bilder liegen durchscheinend übereinander.',
  'tilt-shift':
    'Selektive Schärfe, die Szenen oft wie eine Miniatur wirken lässt.',
  thermal: 'Ein Wärmebild in Falschfarben statt des sichtbaren Lichts.',
  'anamorphic-flare':
    'Waagerechte Lichtstreifen von hellen Quellen, typisch für anamorphotische Objektive.',
  'film-grain': 'Sichtbares Korn auf dem Bild, wie bei analogem Film.',
  'teal-and-orange-grade':
    'Schatten gehen ins Blaugrün, Haut und Lampen bleiben orange.',
  'bleach-bypass': 'Ein entsättigter, silbriger Look mit dichtem Schwarz.',
  'lens-flare':
    'Spiegelungen im Objektiv durch eine Lichtquelle im oder nahe am Bild.',
  bokeh: 'Unscharfe Lichtpunkte, die als Scheiben oder Vielecke erscheinen.',
  'shallow-depth-of-field':
    'Nur eine dünne Ebene ist scharf, Vorder- und Hintergrund verschwimmen.',
  'deep-focus': 'Nahes und Fernes sind gleichzeitig scharf.',
  'rack-focus':
    'Die Schärfe wandert während der Einstellung von einer Ebene zur anderen.',
  glitch: 'Digitale Störungen, Farbversatz und Bildfehler als Stilmittel.',
  vignette: 'Die Ecken werden dunkler und lenken den Blick in die Mitte.',
  'motion-blur': 'Bewegte Dinge verwischen, je nach Belichtungszeit.',
  'light-leak': 'Farbige Streifen und Schleier, als fiele Licht auf den Film.',
  infrared: 'Laub wird blass, der Himmel dunkel, Hauttöne wirken fremdartig.',
  'chromatic-aberration': 'Farbsäume an kontrastreichen Kanten.',
  'split-diopter':
    'Eine halbe Zusatzlinse hält zwei Entfernungen zugleich scharf.',
  'day-for-night':
    'Bei Tag gedreht, abgedunkelt und gekühlt, damit es wie Nacht aussieht.',
  'front-light':
    'Das Hauptlicht nahe der Kamera beleuchtet das Gesicht gleichmäßig, mit wenig Schatten.',
  'side-light':
    'Licht aus 90 Grad, das Hell und Dunkel teilt und Textur zeigt.',
  'three-quarter-light':
    'Das Hauptlicht steht etwa 45 Grad seitlich und leicht über Augenhöhe.',
  'softbox-light':
    'Eine große Studioleuchte mit weichem, gleichmäßigem Licht und eckigem Reflex im Auge.',
  'ring-light':
    'Ein Lichtring um das Objektiv, der gleichmäßig ausleuchtet und einen runden Reflex im Auge lässt.',
  catchlight: 'Ein kleiner Lichtreflex im Auge, der es lebendig wirken lässt.',
  'tungsten-light': 'Warmes, oranges Licht von etwa 3200 K aus Glühlampen.',
  'daylight-balanced-light':
    'Neutral weißes Licht von etwa 5600 K, wie die Mittagssonne.',
  'open-shade':
    'Das Motiv steht im Schatten, wird aber vom offenen Himmel beleuchtet.',
  'lighting-ratio':
    'Das Verhältnis von Hauptlicht zu Aufhellung, etwa 2:1 für sanfte oder 8:1 für tiefe Schatten.',
  'kicker-light':
    'Licht von schräg hinten, das Wange, Kiefer oder Schulter streift.',
  'wide-angle-lens':
    'Kurze Brennweite (etwa 16 bis 28 mm), die viel zeigt und nahe Dinge dehnt.',
  '35mm-lens':
    'Ein leichtes Weitwinkel, das Motiv und etwas Umgebung fast ohne Verzerrung zeigt.',
  '50mm-lens': 'Eine Normalbrennweite, die dem Blick des Auges nahekommt.',
  '85mm-portrait-lens':
    'Ein kurzes Tele, das Gesichtern schmeichelt und den Hintergrund weich macht.',
  'telephoto-compression':
    'Ein langes Objektiv (ab 135 mm) rückt Fernes optisch dicht an das Motiv.',
  'macro-lens':
    'Ein Objektiv für kleinste Abstände, das winzige Motive groß und detailreich zeigt.',
  'fisheye-lens':
    'Ein extremes Weitwinkel mit starker Wölbung und gebogenem Horizont.',
  'anamorphic-lens':
    'Ein Kinoobjektiv für Breitbild, mit ovalem Bokeh und waagerechten Lichtstreifen.',
  'wide-aperture':
    'Eine kleine Blendenzahl (etwa f/1.4 bis f/2.8) mit viel Licht und dünner Schärfeebene.',
  'stopped-down-aperture':
    'Eine große Blendenzahl (etwa f/8 bis f/16), die fast alles scharf zeigt.',
  'vintage-lens':
    'Ein älteres Objektiv mit wenig Kontrast, weichen Ecken und wirbeligem Bokeh.',
  'diffusion-filter':
    'Ein Filter, der Lichter leuchten lässt und Kontrast und Details weicher macht.',
  'warm-grade':
    'Farben gehen ins Bernstein und Orange, mit goldenem Weiß und warmer Haut.',
  'cool-grade':
    'Farben gehen ins Blau und Cyan, mit kaltem Weiß und kühlen Schatten.',
  'desaturated-palette':
    'Farben sind Richtung Grau zurückgenommen und wirken gedämpft.',
  'saturated-palette': 'Farben sind kräftig, nahe an voller Intensität.',
  'lifted-blacks':
    'Schatten sind zu weichem Grau oder einem Farbton aufgehellt.',
  'high-contrast-grade':
    'Tiefes Schwarz und helles Weiß mit harten Übergängen.',
  'low-contrast-grade':
    'Flache Tonwerte mit weichen Schatten und sanften Lichtern.',
  'split-toning':
    'Lichter und Schatten sind verschieden eingefärbt, etwa warm über kühl.',
  'monochrome-palette':
    'Das Bild besteht aus einem Farbton in verschiedenen Helligkeiten.',
  'complementary-palette':
    'Zwei gegenüberliegende Farben des Farbkreises, etwa Blau und Orange.',
  'analogous-palette':
    'Benachbarte Farben des Farbkreises, etwa Grün, Petrol und Blau.',
  'pastel-palette':
    'Zarte, helle Farben mit wenig Sättigung und milchiger Wirkung.',
  'earth-tones': 'Eine Palette aus Braun, Beige, Oliv, Rost und Creme.',
  'black-and-white': 'Ein Bild ohne Farbe, das von Helligkeit und Textur lebt.',
  'print-film-look':
    'Farben wie auf gescanntem 35-mm-Kinofilm: weicher Kontrast, sanfte Lichter, natürliche Haut, etwas Korn.',
  'film-noir':
    'Krimistil der 1940er: harte Schatten, nasse Straßen, dunkles Schwarz-Weiß und zwielichtige Figuren.',
  'neo-noir':
    'Moderner Noir: dieselben Schatten und Zweifel, in Farbe mit sattem Nachtlicht.',
  'classic-western':
    'Grenzland-Drama mit weiten Landschaften, harter Sonne, Staub und einsamen Figuren.',
  'spaghetti-western':
    'Western aus Italien: extreme Nahaufnahmen gegen weite Totale, Schweiß, Staub und lange Pausen.',
  cyberpunk:
    'Großstadt der nahen Zukunft: dichtes Neon, Regen, Bildschirme, Kabel und abgenutzte Technik.',
  'gothic-horror':
    'Horror aus alten Gemäuern, Kerzenlicht, Nebel und langsamem Grauen.',
  slasher:
    'Horror um einen lauernden Mörder, mit Nachtszenen, heimlichen Blicken und jähen Angriffen.',
  'found-footage':
    'Fiktion als gefundenes Amateurvideo, mit wackligem Bild, Zeitstempel und schlechtem Licht.',
  'cinema-verite':
    'Beobachtender Dokumentarstil mit vorhandenem Licht und Handkamera, ohne sichtbare Inszenierung.',
  mockumentary:
    'Komödie im Dokumentarstil, mit Interviews, Blicken in die Kamera und schnellen Zooms.',
  'romantic-comedy':
    'Warmer, heller Stil mit viel Dialog, schmeichelndem Licht und wohnlichen Orten.',
  'period-drama':
    'Historische Erzählung mit stimmigen Kostümen, Kulissen und Fenster- oder Kerzenlicht.',
  'road-movie':
    'Eine Reise über Landstraßen, im Auto, durch Motels und wechselnde Landschaften.',
  'heist-film':
    'Eleganter Krimistil mit Planung, Technik, verteilten Aufgaben und präzisem Schnitt.',
  'coming-of-age':
    'Jugenddrama mit natürlichem Licht, Kleinstadtorten und persönlichem, nostalgischem Blick.',
  giallo:
    'Italienischer Thrillerstil mit sattem Rot, Blau und Grün, Handschuhfiguren und prunkvollen Räumen.',
  wuxia:
    'Chinesische Kampfkunsthelden mit wehenden Gewändern, schwebenden Kämpfen und malerischer Landschaft.',
  'social-realism':
    'Alltag arbeitender Menschen an echten Orten, mit natürlichem Licht und zurückhaltender Kamera.',
  'fantasy-epic':
    'Große erfundene Welt mit weiten Landschaften, Heeren, Wesen und festlichen Gewändern.',
  'music-video':
    'Stil rund um den Auftritt, mit kräftigen Looks und Schnitt im Rhythmus, kaum Handlung.',
  'oil-painting':
    'Farbe in Schichten mit sichtbaren Pinselstrichen, satten Tönen und weichen Übergängen.',
  watercolor:
    'Durchscheinende Farbe auf Papier, mit Verläufen und weichen Kanten.',
  impressionism:
    'Kurze, sichtbare Striche, die wechselndes Licht statt Details festhalten.',
  expressionism:
    'Verzerrte Formen und starke Farben, die Gefühl über Realität stellen.',
  surrealism: 'Traumlogik: Alltägliches, unmöglich kombiniert oder vergrößert.',
  'art-deco':
    'Geometrie der 1920er und 1930er: Symmetrie, Goldlinien und gestufte Formen.',
  'art-nouveau':
    'Fließende Pflanzenlinien, verzierte Ränder und gedämpfte Flächen aus der Zeit um 1900.',
  bauhaus:
    'Sachliches modernes Design mit Grundfarben, Rastern und einfachen geometrischen Formen.',
  'pop-art':
    'Kräftige Umrisse, helle Farbflächen, Rasterpunkte und Motive aus der Konsumwelt.',
  minimalism: 'Wenige Elemente, viel Freiraum und eine zurückhaltende Palette.',
  brutalism:
    'Roher Beton, schwere Blöcke und offene Konstruktion, oder dieselbe Wucht in Grafik.',
  'ukiyo-e':
    'Japanischer Holzschnitt mit flachen Farben, klaren Umrissen und gemusterten Wellen oder Himmeln.',
  'cel-shading':
    'Formen mit flachen Farbstufen und dunklen Umrissen, wie im Zeichentrick.',
  claymation:
    'Stop-Motion mit Knetfiguren, samt Fingerabdrücken und leicht unruhiger Bewegung.',
  'pixel-art': 'Bilder aus sichtbaren quadratischen Pixeln mit wenigen Farben.',
  'low-poly': '3D-Formen aus wenigen sichtbaren, flachen Flächen.',
  'isometric-illustration':
    'Objekte schräg von oben mit parallelen Linien, ohne perspektivische Verkleinerung.',
  'line-art': 'Zeichnung aus Konturlinien mit wenig oder keiner Schattierung.',
  vaporwave:
    'Collage in Pastellrosa und Cyan mit Statuen, Rastern und früher Computergrafik.',
  photorealism:
    'Ein Bild, das wie ein echtes Foto aussieht, mit natürlicher Textur und natürlichem Licht.',
  'flat-design':
    'Einfache Formen und Farbflächen ohne Tiefe, Textur oder echte Schatten.',
  collage:
    'Ausgeschnittene Bilder, Papier und Schrift, zu einem Bild geschichtet.',
  'editorial-photography':
    'Bilder im Magazinstil, die mit Styling, Ort und überlegtem Licht eine Geschichte erzählen.',
  risograph:
    'Körniger Druck in Sonderfarben mit leichtem Versatz und überlappenden Tinten.',
};
