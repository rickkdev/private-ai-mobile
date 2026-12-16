export const languages = { device: 'Device', en: 'EN', de: 'DE' } as const;
export type Language = keyof typeof languages;

export function recognitionLocale(language: Language, deviceLocale: string) {
  return language === 'en' ? 'en-US' : language === 'de' ? 'de-DE' : deviceLocale;
}

export type Capture =
  | { id: string; phase: 'preparing' | 'finalizing'; text: string }
  | { id: string; phase: 'assets'; text: string; fraction: number }
  | { id: string; phase: 'recording'; text: string; startedAt: number };

export type DictationEvent = { id: string } & (
  | { type: 'assets'; fraction: number }
  | { type: 'recording' }
  | { type: 'transcript' | 'finished'; text: string }
  | { type: 'error'; message: string }
);

export function applyDictationEvent(current: Capture | null, event: DictationEvent, now: number):
  { capture: Capture | null; finalized?: string; error?: string } | null {
  if (!current || current.id !== event.id) return null;
  switch (event.type) {
    case 'assets':
      if (current.phase !== 'preparing' && current.phase !== 'assets') return null;
      return { capture: { id: current.id, text: current.text, phase: 'assets', fraction: event.fraction } };
    case 'recording':
      if (current.phase !== 'preparing' && current.phase !== 'assets') return null;
      return { capture: { id: current.id, text: current.text, phase: 'recording', startedAt: now } };
    case 'transcript':
      return { capture: { ...current, text: event.text } };
    case 'finished':
      return { capture: null, finalized: event.text };
    case 'error':
      return { capture: null, error: event.message };
  }
}

export function appendDictation(draft: string, transcript: string, maxLength: number) {
  const text = transcript.trim();
  const combined = text ? draft + (draft && !/\s$/.test(draft) ? ' ' : '') + text : draft;
  let truncated = combined.slice(0, maxLength);
  if (/[\uD800-\uDBFF]$/.test(truncated)) truncated = truncated.slice(0, -1);
  return { draft: truncated, overflow: combined.length > maxLength };
}
