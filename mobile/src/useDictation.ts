import { requireOptionalNativeModule } from 'expo';
import { getLocales } from 'expo-localization';
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { applyDictationEvent, type Capture, type DictationEvent, type Language, recognitionLocale } from './dictationState';

interface NativeDictation {
  addListener(name: 'dictationEvent', listener: (event: DictationEvent) => void): { remove(): void };
  isAvailable(): boolean;
  start(id: string, locale: string): Promise<void>;
  stop(id: string): Promise<void>;
  cancel(id: string): Promise<void>;
}

const nativeDictation = Platform.OS === 'ios' ? requireOptionalNativeModule<NativeDictation>('PrivateAIDictation') : null;
const supported = nativeDictation?.isAvailable() ?? false;
let sequence = 0;

export function useDictation(onFinished: (text: string) => void) {
  const [language, setLanguage] = useState<Language>('device');
  const [capture, setCapture] = useState<Capture | null>(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  const active = useRef<Capture | null>(null);
  const finished = useRef(onFinished);
  finished.current = onFinished;
  const deviceLanguage = getLocales()[0]?.languageTag;

  function update(next: Capture | null) {
    active.current = next;
    setCapture(next);
  }

  function cancel(message = '') {
    const id = active.current?.id;
    update(null);
    setError(message);
    if (id) void nativeDictation?.cancel(id).catch(() => {});
  }

  useEffect(() => {
    if (!supported || !nativeDictation) return;
    const event = nativeDictation.addListener('dictationEvent', (value) => {
      const next = applyDictationEvent(active.current, value, Date.now());
      if (!next) return;
      update(next.capture);
      if (next.error) setError(next.error);
      if (next.finalized !== undefined) finished.current(next.finalized);
    });
    const state = AppState.addEventListener('change', (value) => {
      if (value === 'background' && active.current) cancel('Dictation was interrupted. Your draft was kept.');
    });
    return () => {
      event.remove();
      state.remove();
      const id = active.current?.id;
      active.current = null;
      if (id) void nativeDictation.cancel(id).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (capture?.phase !== 'recording') return;
    setNow(Date.now());
    const interval = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(interval);
  }, [capture?.phase]);

  async function start() {
    if (!supported || !nativeDictation || active.current) return;
    if (!deviceLanguage && language === 'device') {
      setError('Could not read the device language. Select EN or DE to continue.');
      return;
    }
    const id = `${Date.now()}-${++sequence}`;
    const isActive = () => active.current?.id === id;
    setError('');
    update({ id, phase: 'preparing', text: '' });
    try {
      await nativeDictation.start(id, recognitionLocale(language, deviceLanguage ?? ''));
      if (!isActive()) await nativeDictation.cancel(id);
    } catch {
      if (isActive()) cancel('Could not start on-device dictation. Try again or keep typing.');
    }
  }

  async function stop() {
    const current = active.current;
    if (!nativeDictation || current?.phase !== 'recording') return;
    update({ id: current.id, phase: 'finalizing', text: current.text });
    try {
      await nativeDictation.stop(current.id);
    } catch {
      if (active.current?.id === current.id) cancel('Dictation could not finish. Your draft was kept.');
    }
  }

  return {
    supported, language, deviceLanguage, setLanguage, error, setError, capture, start, stop, cancel,
    seconds: capture?.phase === 'recording' ? Math.max(0, Math.floor((now - capture.startedAt) / 1000)) : 0,
  };
}
