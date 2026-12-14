'use client';
import type { GiftLocale } from '@data/gift-paths';
import { useState } from 'react';

const labels = {
  en: ['Your note (only on this page)', 'Print or save PDF'],
  fr: [
    'Votre message (sur cette page uniquement)',
    'Imprimer ou enregistrer en PDF',
  ],
  de: [
    'Deine Nachricht (nur auf dieser Seite)',
    'Drucken oder als PDF speichern',
  ],
  es: ['Tu mensaje (solo en esta página)', 'Imprimir o guardar PDF'],
  he: ['ההודעה שלך (בעמוד הזה בלבד)', 'הדפסה או שמירה כ־PDF'],
  hi: ['आपका संदेश (केवल इस पेज पर)', 'प्रिंट करें या PDF सहेजें'],
  ta: ['உங்கள் செய்தி (இந்தப் பக்கத்தில் மட்டும்)', 'அச்சிடு அல்லது PDF ஆகச் சேமி'],
  ar: ['رسالتك (في هذه الصفحة فقط)', 'طباعة أو حفظ PDF'],
};
export function GiftNote({ locale }: { locale: GiftLocale }) {
  const [note, setNote] = useState('');
  const [label, print] = labels[locale];
  return (
    <section className="space-y-5">
      <label className="block print:hidden">
        {label}
        <textarea
          className="mt-3 block w-full rounded-xl border bg-transparent p-4"
          dir="auto"
          rows={5}
          autoComplete="off"
          maxLength={1000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      <p
        dir="auto"
        className="hidden whitespace-pre-wrap font-serif text-2xl print:block"
      >
        {note}
      </p>
      <button
        type="button"
        className="rounded-full bg-foreground px-6 py-3 text-background disabled:opacity-50 print:hidden"
        disabled={!note.trim()}
        onClick={() => window.print()}
      >
        {print}
      </button>
    </section>
  );
}
