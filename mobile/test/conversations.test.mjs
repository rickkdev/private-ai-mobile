import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chatContext, restoreBots, startTurn, updateReply } from '../src/conversations.ts';
import { consumeReply, previewReply } from '../src/stream.ts';

const bot = {
  id: 'bot-1', name: 'Travel', instructions: 'Plan trains', provider: 'preview',
  draft: ' Plan a trip ', messages: [], updatedAt: 0,
};

test('draft, completed replies and partial replies recover without resuming a stream', () => {
  let state = startTurn(bot, '1', 200);
  assert.equal(state.draft, '');
  state = updateReply(state, '1-reply', 'complete', 'Berlin');
  state = startTurn({ ...state, draft: 'What is next?' }, '2', 300);
  state = updateReply(state, '2-reply', 'streaming', 'Try ');
  const [reopened] = restoreBots(JSON.stringify([{ ...state, draft: 'An unfinished idea' }]));
  assert.equal(reopened.draft, 'An unfinished idea');
  assert.deepEqual(reopened.messages.at(-1), { id: '2-reply', role: 'assistant', content: 'Try ', status: 'stopped' });
  assert.deepEqual(chatContext(reopened), [
    { role: 'system', content: 'Plan trains' },
    { role: 'user', content: 'Plan a trip' },
    { role: 'assistant', content: 'Berlin' },
    { role: 'user', content: 'What is next?' },
  ]);
});

test('stopping a reply keeps partial text and ignores late events', () => {
  const partial = updateReply(startTurn(bot, '1', 1), '1-reply', 'streaming', 'Ber');
  const stopped = updateReply(partial, '1-reply', 'stopped');
  assert.deepEqual(updateReply(stopped, '1-reply', 'complete', 'lin').messages, stopped.messages);
});

test('NDJSON handles split UTF-8 and multiple events per chunk', async () => {
  const bytes = new TextEncoder().encode('{"type":"text.delta","text":"Grüße"}\n{"type":"run.completed"}\n');
  const split = bytes.indexOf(195) + 1;
  let reply = '';
  await consumeReply(new ReadableStream({ start(controller) {
    controller.enqueue(bytes.slice(0, split));
    controller.enqueue(bytes.slice(split));
    controller.close();
  } }), (text) => { reply += text; });
  assert.equal(reply, 'Grüße');
});

test('provider failure and incomplete replies do not become successful', async () => {
  const stream = (message) => new Response(message).body;
  await assert.rejects(consumeReply(stream('{"type":"run.failed","message":"Try again"}\n'), assert.fail), /Try again/);
  await assert.rejects(consumeReply(stream('\n'), assert.fail), /before the reply finished/);
});

test('the on-device preview produces no more text after stop', async () => {
  const controller = new AbortController();
  const parts = [];
  await previewReply(controller.signal, (text) => {
    parts.push(text);
    controller.abort();
  });
  assert.deepEqual(parts, ['This is a local preview. ']);
});
