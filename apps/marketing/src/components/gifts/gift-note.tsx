'use client';
import type { GiftLocale } from '@data/gift-paths';
import { Button } from '@ui/primitives/button';
import { Label } from '@ui/primitives/label';
import { Textarea } from '@ui/primitives/textarea';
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
      <div className="flex flex-col gap-3 print:hidden">
        <Label htmlFor="gift-note">{label}</Label>
        <Textarea
          id="gift-note"
          dir="auto"
          rows={8}
          autoComplete="off"
          maxLength={1000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
      <p
        dir="auto"
        className="hidden whitespace-pre-wrap font-serif text-2xl print:block"
      >
        {note}
      </p>
      <Button
        type="button"
        className="print:hidden"
        disabled={!note.trim()}
        onClick={() => window.print()}
      >
        {print}
      </Button>
    </section>
  );
}
