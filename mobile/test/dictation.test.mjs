import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appendDictation, applyDictationEvent, recognitionLocale } from '../src/dictationState.ts';

test('recognition uses the exact device locale unless EN or DE is selected', () => {
  assert.equal(recognitionLocale('device', 'de-CH'), 'de-CH');
  assert.equal(recognitionLocale('en', 'de-CH'), 'en-US');
  assert.equal(recognitionLocale('de', 'en-GB'), 'de-DE');
});

test('partial text never commits and late events after cancel cannot change a draft', () => {
  const preparing = { id: 'capture-1', phase: 'preparing', text: '' };
  const assets = applyDictationEvent(preparing, { id: 'capture-1', type: 'assets', fraction: 0.6 }, 0);
  assert.equal(assets.capture.fraction, 0.6);
  const { capture } = applyDictationEvent(assets.capture, { id: 'capture-1', type: 'recording' }, 1234);
  assert.equal(capture.startedAt, 1234);
  assert.equal(applyDictationEvent(capture, { id: 'capture-1', type: 'assets', fraction: 1 }, 0), null);
  assert.deepEqual(applyDictationEvent(capture, { id: 'capture-1', type: 'transcript', text: 'Ve' }, 0),
    { capture: { ...capture, text: 'Ve' } });
  const final = { id: 'capture-1', type: 'finished', text: 'Verbindung' };
  assert.equal(applyDictationEvent(null, final, 0), null);
  assert.equal(applyDictationEvent({ ...preparing, id: 'capture-2' }, final, 0), null);
  assert.deepEqual(applyDictationEvent(capture, final, 0), { capture: null, finalized: 'Verbindung' });
  assert.deepEqual(applyDictationEvent(capture, { id: 'capture-1', type: 'error', message: 'Interrupted' }, 0),
    { capture: null, error: 'Interrupted' });
});

test('finalized dictation appends to the typed draft without breaking a Unicode character', () => {
  assert.deepEqual(appendDictation('Plan:', ' Berlin ', 30), { draft: 'Plan: Berlin', overflow: false });
  assert.deepEqual(appendDictation('Plan:\n', 'Berlin', 30), { draft: 'Plan:\nBerlin', overflow: false });
  assert.deepEqual(appendDictation('Plan', '   ', 30), { draft: 'Plan', overflow: false });
  assert.deepEqual(appendDictation('Plan', '🚂 trip', 6), { draft: 'Plan ', overflow: true });
});
