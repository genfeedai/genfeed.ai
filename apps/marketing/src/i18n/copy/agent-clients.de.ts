import type { AgentClientsCopy } from './agent-clients-types';

const CLAUDE_CONNECTOR =
  'Öffnen Sie in Claude Anpassen → Konnektoren → + Hinzufügen → Eigenen Konnektor hinzufügen. Nennen Sie ihn Genfeed, fügen Sie die URL unten ein und bestätigen Sie die Anmeldung im Browser. Ist Hinzufügen nicht verfügbar, fragen Sie die Inhaberin oder den Inhaber Ihres Workspace.';

export const AGENT_CLIENTS_COPY_DE: AgentClientsCopy = {
  clients: {
    chatgpt: {
      about:
        'ChatGPT ist der KI-Assistent von OpenAI. Er kann Remote-MCP-Server anbinden, sodass Genfeed-Tools aus einer ChatGPT-Unterhaltung laufen.',
      description:
        'Holen Sie Genfeed in ChatGPT. Verbinden Sie Ihren Markenkontext, erzeugen Sie Bilder und Video und machen Sie aus einer Unterhaltung Inhalte, die zur Prüfung bereitstehen.',
      extraFaq: [
        {
          answer:
            'ChatGPT verbindet sich über eine eigene MCP-App. Folgen Sie der ChatGPT-Einrichtung auf dieser Seite; die Verfügbarkeit hängt von den Berechtigungen Ihres Kontos und Workspace ab.',
          question: 'Gibt es einen Installationsbefehl für ChatGPT?',
        },
      ],
    },
    claude: {
      about:
        'Claude ist der KI-Assistent von Anthropic im Web, auf dem Desktop und mobil. Er kann einen Remote-MCP-Server als eigenen Konnektor hinzufügen, sodass Genfeed-Tools in einem normalen Claude-Chat funktionieren.',
      description:
        'Texten, erzeugen, planen und messen Sie Inhalte in Claude mit Ihren Genfeed-Marken. Verbinden Sie sich über einen Remote-MCP-Konnektor und prüfen Sie Entwürfe, bevor sie erscheinen.',
      extraFaq: [
        {
          answer:
            'Nein. Claude nutzt die allgemeine Remote-MCP-Konfiguration auf dieser Seite. Claude Code ist der Client mit eigenem Installationsbefehl.',
          question: 'Hat Claude einen eigenen Installationsbefehl?',
        },
      ],
    },
    'claude-code': {
      about:
        'Claude Code ist das agentische Coding-Tool von Anthropic für Terminal und IDE. Es fügt einen Remote-MCP-Server mit einem Befehl hinzu, sodass die Sitzung, die Code ausliefert, auch Posts entwerfen, vorhandene Assets planen und Analysen lesen kann.',
      description:
        'Verwalten Sie Marken, Entwürfe, Medien, Planung und Analysen in Claude Code. Fügen Sie den Remote-MCP-Server mit einem Befehl hinzu und melden Sie sich im Browser an.',
      extraFaq: [
        {
          answer:
            'Führen Sie nach der Browser-Anmeldung den Prüfbefehl aus und bitten Sie Claude Code dann, Ihre Marken aufzulisten. Fügen Sie niemals einen Schlüssel in den Chat ein.',
          question: 'Woran erkenne ich, dass Claude Code verbunden ist?',
        },
      ],
    },
    'claude-cowork': {
      about:
        'Claude Cowork ist der Desktop-Agent von Anthropic für Wissensarbeit außerhalb des Terminals. Er nutzt dieselben Remote-MCP-Konnektoren wie Claude, Genfeed verbindet sich also über die gemeinsame URL.',
      description:
        'Planen Sie Kampagnen, erzeugen Sie Assets und terminieren Sie sie mit Claude Cowork und Genfeed. Verbinden Sie den Remote-MCP-Server und prüfen Sie jeden Entwurf zuerst.',
      extraFaq: [
        {
          answer:
            'Nein. Cowork nutzt dieselbe URL wie jeder andere Client: https://mcp.genfeed.ai/mcp.',
          question: 'Nutzt Cowork einen anderen Endpunkt?',
        },
      ],
    },
    codex: {
      about:
        'Codex ist der Coding-Agent von OpenAI für Terminal und IDE. Er liest MCP-Server aus ~/.codex/config.toml und fügt sie mit codex mcp add hinzu.',
      description:
        'Geben Sie Codex ein kreatives Werkzeugset. Installieren Sie Genfeed, um mit Ihren Marken zu arbeiten, Kampagnen-Assets zu erzeugen und Inhalte im selben Workspace zu verwalten.',
      extraFaq: [
        {
          answer:
            'Ja. Der Konfigurationsblock auf dieser Seite ist das TOML, das der Verbindungshelfer für Codex erzeugt, neben dem Installationsbefehl.',
          question: 'Woher stammt die Codex-Konfiguration?',
        },
      ],
    },
    cursor: {
      about:
        'Cursor ist ein KI-Code-Editor. Sein Agent lädt Remote-MCP-Server, sodass Genfeed-Tools direkt neben Ihrem Code liegen.',
      description:
        'Holen Sie die kreativen Tools von Genfeed in Cursor. Fügen Sie den Konnektor hinzu, um auf den Markenkontext zuzugreifen, Medien zu erzeugen und Launch-Inhalte in Ihrem Editor vorzubereiten.',
      extraFaq: [
        {
          answer:
            'Mit Zu Cursor hinzufügen öffnen Sie die native Installation des Konnektors und schließen dann OAuth im Browser ab. Sie können den Server auch manuell in den MCP-Einstellungen von Cursor hinzufügen.',
          question: 'Hat Cursor eine eigene CLI?',
        },
      ],
    },
    gemini: {
      about:
        'Gemini CLI ist der Terminal-Agent von Google. Seine Genfeed-Erweiterung fügt das Playbook und den gehosteten MCP-Konnektor hinzu; diese Anleitung verbindet nicht die Gemini-Web-App.',
      description:
        'Erweitern Sie Gemini CLI um Genfeed. Installieren Sie die Erweiterung, um Markenkontext, Mediengenerierung und Content-Workflows in Ihr Terminal zu holen.',
      extraFaq: [
        {
          answer:
            'Installieren Sie die Genfeed-Erweiterung in Gemini CLI mit dem Befehl auf dieser Seite. Sie enthält das Playbook und verbindet sich mit demselben gehosteten MCP-Server.',
          question: 'Kann Gemini denselben Server nutzen wie Claude?',
        },
      ],
    },
    grok: {
      about:
        'Grok ist der KI-Assistent von xAI. Er unterstützt Remote-MCP-Server, sodass Genfeed-Tools aus einer Grok-Unterhaltung laufen können.',
      description:
        'Verbinden Sie Grok mit Ihrem Genfeed-Workspace. Erkunden Sie Ihre Marken, erzeugen Sie Medien und entwickeln Sie Kampagnen in einer einzigen Unterhaltung.',
      extraFaq: [
        {
          answer:
            'Nein. Grok ist der Chat-Assistent. Grok Bot ist das Teammitglied, das immer läuft, mit eigenem Cloud-Rechner und eigener Seite unter https://genfeed.ai/grok-bot. Beide nutzen dieselbe MCP-URL.',
          question: 'Ist Grok dasselbe wie Grok Bot?',
        },
      ],
    },
    'grok-bot': {
      about:
        'Grok Bot ist das stets aktive KI-Teammitglied von xAI und Cursor. Jeder Bot läuft auf einem eigenen Cloud-Rechner und nutzt Plugins und Remote-MCP-Server, sodass Routinen auch laufen, wenn Sie offline sind.',
      description:
        'Geben Sie Grok Bot einen verbundenen kreativen Workspace. Nutzen Sie den Markenkontext und die Medien-Tools von Genfeed in den Routinen, die Sie ohnehin ausführen.',
      extraFaq: [
        {
          answer:
            'Ja. Bitten Sie den Bot, aus einer Anfrage eine Routine zu machen. Jeder Lauf entwirft in Genfeed und hält Posts zur Prüfung zurück, und Sie entscheiden nach Ihrer Rückkehr, was erscheint.',
          question: 'Kann Grok Bot nach Zeitplan posten?',
        },
        {
          answer:
            'Nein. Grok ist der Chat-Assistent von xAI (https://genfeed.ai/grok). Grok Bot ist das stets aktive Teammitglied, das Routinen auf einem eigenen Cloud-Rechner ausführt.',
          question: 'Ist Grok Bot dasselbe wie Grok?',
        },
      ],
    },
    hermes: {
      about:
        'Hermes ist der Open-Source-Agent von Nous Research. Er verbindet sich über Hermes Desktop oder die config.yaml des Terminal-Clients mit Remote-MCP-Servern.',
      description:
        'Verbinden Sie Hermes per Browser-OAuth mit Genfeed. Bringen Sie Markenkontext, Inhaltsentwürfe und Veröffentlichungs-Tools in Ihren Agenten.',
      extraFaq: [
        {
          answer:
            'Tragen Sie Genfeed unter mcp_servers in ~/.hermes/config.yaml mit der gehosteten URL und auth: oauth ein. Führen Sie hermes mcp login genfeed in einem neuen Terminal aus und starten Sie Hermes dann neu oder nutzen Sie /reload-mcp.',
          question: 'Wie verbinde ich mich vom Hermes-Terminal-Client?',
        },
      ],
    },
    muse: {
      about:
        'Meta Muse ist der persönliche KI-Agent von Meta. Er erledigt Aufgaben über Konnektoren und kann aus einer Remote-MCP-Server-URL, die Sie ihm im Chat geben, einen eigenen Konnektor bauen. Er ist getrennt von Meta AI, dem Assistenten in Facebook, Instagram und Messenger.',
      description:
        'Holen Sie Genfeed in Meta Muse. Verbinden Sie es einmal, um mit Ihren Marken zu arbeiten, kreative Assets zu erzeugen und Kampagnen aus einer Unterhaltung vorzubereiten.',
      extraFaq: [
        {
          answer:
            'Noch nicht. Genfeed verbindet sich als eigener Muse-Konnektor. Fügen Sie den Prompt von dieser Seite in einen Muse-Chat ein und bestätigen Sie den Anmeldelink, den er zurückschickt.',
          question: 'Ist Genfeed im Konnektor-Verzeichnis von Muse?',
        },
        {
          answer:
            'Nein. Meta AI ist der Assistent in Facebook, Instagram und Messenger. Meta Muse ist der getrennte Agent, der über Konnektoren handelt.',
          question: 'Ist Meta Muse dasselbe wie Meta AI?',
        },
      ],
    },
    openclaw: {
      about:
        'OpenClaw ist ein Open-Source-Agent für den persönlichen Gebrauch, den Sie selbst betreiben. Er lädt Remote-MCP-Server, sodass Genfeed-Tools überall verfügbar sind, wo OpenClaw ohnehin zuhört.',
      description:
        'Verbinden Sie Ihren OpenClaw-Agenten mit Genfeed. Fügen Sie das Playbook und die kreativen Tools für markengerechte Medien, Inhalte und wiederholbare Workflows hinzu.',
      extraFaq: [
        {
          answer:
            'Nein. OpenClaw nutzt die allgemeine Remote-MCP-Konfiguration und dieselbe Verbindungs-URL wie jeder andere Client.',
          question: 'Wird OpenClaw anders konfiguriert?',
        },
      ],
    },
  },
  commands: {
    authorizeHermes: 'Hermes autorisieren',
    configuration: 'Konfiguration',
    connectUrl: 'Verbindungs-URL',
    copy: 'Kopieren',
    copyLabel: (label) => `${label} kopieren`,
    environment: 'Umgebung',
    installCommand: 'Installationsbefehl',
    verify: 'Prüfen',
  },
  content: {
    breadcrumb: 'Genfeed Agent',
    ctaDescription:
      'Bringen Sie Ihren Markenkontext und Ihre kreativen Tools dorthin, wo Sie ohnehin arbeiten.',
    ctaTitle: (name) => `Nutzen Sie Genfeed aus ${name}.`,
    faqTitle: (name) => `${name} und Genfeed: häufige Fragen`,
    heroDetails: (method) =>
      `${method} · Anmeldung im Browser · Ihr Genfeed-Workspace`,
    howTo: (name) => `So verbinden Sie ${name} mit Genfeed`,
    lead: (name) => `Mit Genfeed verbunden, kann ${name}:`,
    metaTitle: (title) => `${title}: Verbindung über MCP`,
    othersDescription:
      'Verbinden Sie Ihren Agenten mit Ihrem Genfeed-Workspace.',
    othersTitle: 'Genfeed mit anderen KI-Agenten nutzen',
    platformsDescription: (name) =>
      `${name} entwirft und plant für die Kanäle, die Sie in Genfeed verbinden, und veröffentlicht mit Ihrem Einverständnis. YouTube ist nur in der Genfeed-App verfügbar.`,
    platformsTitle: (name) => `Auf welchen Plattformen kann ${name} posten?`,
    signUp: 'Jetzt loslegen',
    title: (name) => `Genfeed für ${name}`,
    viewPricing: 'Tarife ansehen',
    workspaceTitle: (name) => `Ihr kreativer Arbeitsplatz, in ${name}`,
  },
  examples: {
    eyebrow: '02 / Vom Briefing zum fertigen Ergebnis',
    figures: [
      {
        alt: 'Erzeugte Produktkampagne mit bernsteinfarbenem Glas in einem sonnigen Terrakotta-Studio',
        asset: 'campaign',
        prompt:
          'Erzeuge Produktbilder nach meinen Markenrichtlinien und bereite drei kreative Richtungen zur Prüfung vor.',
        title: 'Eine Kampagne in Ihrer visuellen Identität',
      },
      {
        alt: 'Erzeugtes redaktionelles Porträt einer Creative Director in einem blauen Studio',
        asset: 'creator',
        prompt:
          'Mach aus meinem Launch-Briefing ein Konzept für ein Hochformat-Video, mit Skript und passenden Bildern.',
        title: 'Eine Geschichte, gebaut für den Bildschirm',
      },
    ],
    illustrative: 'Beispiel für erzeugte Inhalte',
    intro:
      'Ihr Markenkontext, Ihre kreativen Tools und Ihre Inhaltsbibliothek begleiten Sie. Diese Beispiele zeigen, was Sie anfragen können.',
    titleAfter: 'Erstellen mit Genfeed.',
    titleBefore: (name) => `Planen in ${name}.`,
  },
  installations: {
    chatgpt: {
      destinationLabel: 'ChatGPT öffnen',
      instruction:
        'Öffnen Sie in ChatGPT im Web Einstellungen → Apps und aktivieren Sie den Entwicklermodus, wo Ihr Konto oder Workspace ihn erlaubt. Wählen Sie Erstellen, nennen Sie die App Genfeed, fügen Sie die Konnektor-URL unten ein und wählen Sie OAuth. Voller MCP-Zugriff zum Lesen und Schreiben setzt Business oder Enterprise/Edu und die Berechtigung des Workspace voraus; Pro unterstützt Lesen und Abrufen. Ist Erstellen nicht verfügbar, fragen Sie Ihre Workspace-Administration. Genfeed ist noch nicht im öffentlichen Verzeichnis gelistet.',
      label: 'Mit ChatGPT verbinden',
      method: 'Eigene ChatGPT-App',
    },
    claude: {
      destinationLabel: 'Claude Anpassen öffnen',
      instruction: CLAUDE_CONNECTOR,
      label: 'Zu Claude hinzufügen',
      method: 'Claude-Konnektor',
    },
    'claude-code': {
      instruction:
        'Führen Sie `claude mcp add --transport http genfeed --scope user https://mcp.genfeed.ai/mcp` in Ihrem Terminal aus, öffnen Sie dann /mcp in Claude Code, wählen Sie Genfeed und schließen Sie die Anmeldung im Browser ab. Die Konnektor-URL unten ist dieselbe Adresse.',
      label: 'Zu Claude Code hinzufügen',
      method: 'Claude-Code-MCP-Server',
    },
    'claude-cowork': {
      destinationLabel: 'Claude Anpassen öffnen',
      instruction: `${CLAUDE_CONNECTOR} Aktivieren Sie Genfeed anschließend in Ihrer Cowork-Aufgabe.`,
      label: 'Zu Cowork hinzufügen',
      method: 'Cowork-Konnektor',
    },
    codex: {
      instruction:
        'Führen Sie diesen Befehl aus, um die Quelle des Genfeed-Plugins zu registrieren. Aktualisieren oder starten Sie Codex neu, öffnen Sie Plugins, wählen Sie die Quelle Genfeed und installieren Sie Genfeed. Die Registrierung allein installiert das Plugin nicht. Schließen Sie OAuth ab, wenn Sie dazu aufgefordert werden.',
      label: 'In Codex installieren',
      method: 'Codex-Plugin',
    },
    cursor: {
      destinationLabel: 'Genfeed zu Cursor hinzufügen',
      instruction:
        'Öffnen Sie den Installationslink, bestätigen Sie den Genfeed-MCP-Server in Cursor und melden Sie sich mit Genfeed-OAuth an. Das installiert den Konnektor; das Playbook gibt es separat im Agent-Repository.',
      label: 'Zu Cursor hinzufügen',
      method: 'Native Cursor-Installation',
    },
    gemini: {
      instruction:
        'Führen Sie diesen Befehl in Gemini CLI aus, um die Genfeed-Erweiterung mit Playbook und MCP-Konnektor zu installieren. Schließen Sie die Authentifizierung im Client ab. Diese Einrichtung gilt für Gemini CLI, nicht für die Gemini-Web-App.',
      label: 'In Gemini CLI installieren',
      method: 'Gemini-CLI-Erweiterung',
    },
    grok: {
      destinationLabel: 'Grok-Konnektoren öffnen',
      instruction:
        'Öffnen Sie die Grok-Konnektoren, wählen Sie Neuer Konnektor → Benutzerdefiniert, fügen Sie die Genfeed-MCP-URL ein und schließen Sie OAuth ab.',
      label: 'Zu Grok hinzufügen',
      method: 'Grok-Konnektor',
    },
    'grok-bot': {
      instruction:
        'Fügen Sie den Verbindungs-Prompt unten in Ihren Grok-Bot-Chat ein und bestätigen Sie dann den Genfeed-Anmeldelink in Ihrem Browser.',
      label: 'Grok Bot verbinden',
      method: 'Verbindung aus dem Chat',
    },
    hermes: {
      destinationLabel: 'Genfeed zu Hermes hinzufügen',
      instruction:
        'Öffnen Sie den Installationslink in Hermes Desktop, bestätigen Sie den Genfeed-MCP-Server und genehmigen Sie die Anmeldung im Browser. Für den Terminal-Client folgen Sie der CLI-Anleitung.',
      label: 'Zu Hermes hinzufügen',
      method: 'Hermes-MCP-Konnektor',
    },
    muse: {
      instruction:
        'Fügen Sie den Verbindungs-Prompt unten in Meta Muse ein und bestätigen Sie dann den Genfeed-Anmeldelink in Ihrem Browser.',
      label: 'Meta Muse verbinden',
      method: 'Verbindung aus dem Chat',
    },
    openclaw: {
      instruction:
        'Installieren Sie das Genfeed-Playbook mit diesem Befehl und konfigurieren Sie dann den gehosteten MCP-Konnektor in Ihrer OpenClaw-Laufzeit mit der URL unten. Die Installation des Playbooks allein verbindet und authentifiziert Genfeed nicht.',
      label: 'OpenClaw einrichten',
      method: 'Playbook + Konnektor',
    },
  },
  setup: {
    cliSetup: 'CLI-Einrichtung',
    connectorUrl: 'Genfeed-Konnektor-URL',
    headingAfter: 'Jetzt verbunden.',
    headingBefore: 'Ihre Tools.',
    hermesAuthorization:
      'Fügen Sie diesen Eintrag in ~/.hermes/config.yaml ein, ohne andere Server zu ersetzen. Führen Sie den Anmeldebefehl in einem neuen Terminal aus und bestätigen Sie die Anmeldung im Browser, starten Sie dann Hermes neu oder führen Sie /reload-mcp aus.',
    manualConfiguration: 'Erweitert: manuelle MCP-Konfiguration',
    manualKeyHeading: 'Erweitert: API-Schlüssel mit begrenztem Umfang',
    manualKeyInstruction:
      'Konfigurieren Sie Ihren Client mit dem Schlüssel mit begrenztem Umfang und prüfen Sie dann die Verbindung.',
    pasteInto: (name) => `In ${name} einfügen`,
    setupPromptIntro: (name) =>
      `Skills fügen das Genfeed-Playbook hinzu. Um auch Ihr Konto zu verbinden, fügen Sie den Einrichtungs-Prompt in ${name} mit Zugriff auf die lokale Shell ein.`,
    setupPromptLabel: 'Einrichtungs-Prompt',
    signInNote: (name) =>
      `Melden Sie sich im Browser bei Genfeed an. Bitten Sie ${name} dann, Ihre Marken anzuzeigen, um die Verbindung zu prüfen.`,
    skillsOnlyCopy:
      'Gepackte Genfeed-Plugins enthalten das Playbook bereits. Nutzen Sie diese Alternative nur mit Skills, wenn Sie sich über MCP ohne Genfeed-Plugin verbinden.',
    skillsOnlyLabel: 'Alternative nur mit Skills',
  },
  shared: {
    capabilities: [
      'Posts entwerfen und zur Prüfung zurückhalten, bevor etwas erscheint.',
      'Bilder und Video aus demselben Markenkontext erzeugen.',
      'Auf in Genfeed bereits verbundenen Kanälen planen und veröffentlichen.',
      'Performance lesen und die Workflows ausführen, die das Konto nutzen darf.',
    ],
    examplePrompts: [
      'Entwirf drei LinkedIn-Posts aus meinem neuesten Blogartikel und halte sie zur Prüfung zurück.',
      'Erzeuge ein Produktvideo im Hochformat für TikTok und plane es für Freitag um 9 Uhr.',
      'Zeige die erfolgreichsten Posts der letzten Woche auf meinen verbundenen Kanälen.',
      'Mach aus diesem Podcast-Transkript einen X-Thread und ein TikTok-Skript.',
    ],
    faq: {
      apiKey: (name) =>
        `Brauche ich einen API-Schlüssel, um Genfeed mit ${name} zu nutzen?`,
      apiKeyAnswerDefault:
        'Nein. Browser-OAuth ist der Standard. Ein API-Schlüssel mit begrenztem Umfang ist die erweiterte Alternative für Clients ohne OAuth und bleibt in der Umgebungsvariable GENFEED_API_KEY.',
      apiKeyAnswerOauth:
        'Nein. Sie bestätigen OAuth in Ihrem Browser. Fügen Sie niemals einen API-Schlüssel oder ein Passwort in den Chat ein.',
      connect: (name) => `Wie verbinde ich ${name} mit Genfeed?`,
      paid: 'Muss ich zum Start bezahlen?',
      paidAnswer:
        'Sie können kostenlos ein Konto anlegen und Ihre Marke einrichten. Erzeugen und Veröffentlichen beginnen mit Ihrer ersten Zahlung: 5 $ für Credits im Wert von 10 $ oder ein Monatstarif; siehe https://genfeed.ai/de/pricing.',
      publish: (name) => `Kann ${name} ohne meine Freigabe veröffentlichen?`,
      publishAnswer: (name) =>
        `Standardmäßig warten Entwürfe in Genfeed auf Ihre Prüfung. Zum Planen oder Veröffentlichen muss ${name} zuerst in Ihrem Chat bei Ihnen nachfragen. Genfeed kann nicht prüfen, ob das geschehen ist, außer bei Newslettern, die immer Ihre Freigabe in Genfeed brauchen. Um das für jeden Kanal zu verlangen, aktivieren Sie für die Marke, dass eine Person jeden Post freigeben muss, oder verbinden Sie sich mit einem API-Schlüssel, der nur Entwürfe erlaubt.`,
      source: 'Wo finde ich den Quellcode und die Einrichtungsanleitung?',
      sourceAnswer: (repository, docs) =>
        `Das Agent-Repository ist ${repository}. Verbindung, OAuth, API-Schlüssel und Berechtigungsumfänge sind unter ${docs} dokumentiert.`,
      url: 'Welche URL verbinde ich?',
      urlAnswer: (url) => `Verbinden Sie diesen Client mit: ${url}.`,
      what: (name) => `Was ist ${name}?`,
    },
  },
  visual: {
    alt: 'Der Genfeed-Agent bei der Arbeit, neben seinem Ergebnis.',
    brandContext: 'Markenkontext',
    creativeTools: 'Kreative Tools',
    preview: 'Vorschau der Integration',
    workspace: 'Ihr Workspace',
  },
};
