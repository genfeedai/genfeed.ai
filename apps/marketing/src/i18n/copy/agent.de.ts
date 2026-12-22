import type { AgentCopy } from './agent-types';

export const AGENT_COPY_DE: AgentCopy = {
  capabilities: {
    heading: 'Was Ihr Agent mit Genfeed tun kann',
    items: [
      'Bilder und Video erzeugen',
      'Beiträge entwerfen und bearbeiten',
      'Planen und veröffentlichen',
      'Leistungsdaten lesen',
      'Workflows ausführen',
      'Marken und Schlüssel verwalten',
    ],
    note: 'Was ein Agent kann, hängt von seinem Client und dem Tarif Ihres Genfeed-Kontos ab.',
  },
  cli: {
    heading: 'Die CLI installieren',
    steps: [
      {
        label: 'Installieren',
        sublabel:
          'Node.js 18+. npm install -g @genfeedai/cli funktioniert ebenfalls.',
      },
      {
        label: 'Anmelden',
        sublabel:
          'Öffnet einen PKCE-Ablauf im Browser. Nutzen Sie genfeed login --key gf_live_... für CI und Rechner ohne Oberfläche.',
      },
      {
        label: 'Den Agenten starten',
        sublabel:
          'Die interaktive Agent-Shell. genfeed chat send "..." führt eine Runde aus und beendet sich.',
      },
    ],
    subheading: 'Drei Befehle vom leeren Terminal zum laufenden Agenten.',
  },
  connect: {
    after: '.',
    before:
      'Geben Sie dem Agenten, den Sie ohnehin nutzen, Zugriff auf die Werkzeuge von Genfeed, oder starten Sie den eigenen Genfeed-Agenten in Ihrem Terminal. Verbinden Sie direkt von dieser Seite aus und melden Sie sich an oder legen Sie Ihr Genfeed-Konto an, wenn Ihr Agent um Freigabe bittet. Wenn Sie Genfeed aus eigenem Code aufrufen, beginnen Sie im',
    between: 'oder lesen Sie',
    developerHub: 'Entwickler-Hub',
    docs: 'die Dokumentation',
    heading: 'Drei Wege zur Verbindung',
  },
  cta: {
    body: 'Legen Sie ein Konto an und verbinden Sie den Agenten, den Sie schon haben. Die Erzeugung nutzt Ihre Genfeed-Credits; Sie prüfen die Ergebnisse vor der Veröffentlichung.',
    browseSkills: 'Den Skill-Katalog durchsuchen',
    heading: 'Agent verbinden',
  },
  hero: {
    description:
      'Fügen Sie Genfeed dem Agenten hinzu, den Sie ohnehin nutzen. Briefen Sie ihn und entwerfen Sie mit dem Kontext Ihrer Marke, erzeugen Sie Bilder, Video und Audio, prüfen, veröffentlichen und verfolgen Sie dann im Dashboard.',
    poster: {
      detail:
        'Standardmäßig beaufsichtigt. Schalten Sie die automatische Veröffentlichung ein, wenn Sie ihm vertrauen, Kanal für Kanal.',
      eyebrow: 'Ihr Agent, mit Genfeed',
      footer: 'Veröffentlicht auf den Kanälen, die Ihr Agent unterstützt',
      items: [
        {
          label: 'Sie sagen',
          value: '„Mach mir eine TikTok-Slideshow zu diesem Produkt.“',
        },
        {
          label: 'Er erstellt',
          value:
            'Sechs Slides, Hook zuerst, Caption und Call-to-Action geschrieben.',
        },
        {
          label: 'Er prüft',
          value: 'Ihre Marke, Ihre Stimme, das richtige Format je Kanal.',
        },
        {
          label: 'Er veröffentlicht',
          value:
            'Nach Ihrer Freigabe oder von selbst, sobald Sie die automatische Veröffentlichung einschalten.',
        },
      ],
      subtitle: 'Sagen Sie in einem Satz, was Sie möchten',
      title: 'Er macht den Inhalt und bringt ihn raus',
    },
    title: 'Nutzen Sie Genfeed aus Ihrem Agenten',
  },
  meta: {
    description:
      'Genfeed als Ihr KI-Agent für Social Media: per MCP zu Claude, ChatGPT, Codex oder Cursor hinzufügen, briefen, dann prüfen, veröffentlichen und auswerten.',
    title: 'KI-Marketing-Agent: Genfeed MCP, CLI und Skills',
  },
  prompts: {
    heading: 'Wofür man ihn einsetzt',
    subheading:
      'Sechs Briefings für Ihren Agenten und was in Ihrem Workspace ankommt.',
  },
  skills: {
    after:
      'die eine wiederholbare Inhaltsdisziplin festhalten. Sie funktionieren in jedem Agenten, der die Konvention liest, mit oder ohne Genfeed-Konto.',
    before:
      'Genfeed veröffentlicht einen offenen Katalog von Produkt-Skills, portable',
    heading: 'Bringen Sie Ihrem Agenten das Handwerk bei',
  },
  surfaces: [
    {
      description:
        'Richten Sie Claude, ChatGPT, Codex, Cursor, Meta Muse, Grok Bot oder jeden Streamable-HTTP-Client auf den gehosteten MCP-Server. Geben Sie OAuth einmal frei; Ihr Agent erhält die Genfeed-Werkzeuge und die Daten Ihres Workspace.',
      title: 'MCP-Server',
    },
    {
      description:
        'Installieren Sie @genfeedai/cli und starten Sie die Genfeed-Agent-Shell in Ihrem Terminal. Erzeugen, planen, veröffentlichen und Analysen lesen, ohne die Tastatur zu verlassen.',
      title: 'Genfeed CLI',
    },
    {
      description:
        'Installieren Sie den Produkt-Skill-Katalog in den Agenten, den Sie ohnehin nutzen. Skills tragen die Inhaltsdisziplin; zum Lesen ist kein Genfeed-Konto nötig.',
      title: 'Agent-Skills',
    },
  ],
};
