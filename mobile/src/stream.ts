export async function previewReply(signal: AbortSignal, onDelta: (text: string) => void) {
  for (const text of ['This is a local preview. ', 'No text was sent to an AI provider. ', 'Choose Venice or Nous when creating a bot to try a live reply.']) {
    await new Promise((resolve) => setTimeout(resolve, 750));
    if (signal.aborted) return;
    onDelta(text);
  }
}

export async function consumeReply(body: ReadableStream<Uint8Array>, onDelta: (text: string) => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  function readLine(line: string) {
    if (!line.trim()) return false;
    const event = JSON.parse(line);
    if (event.type === 'text.delta' && typeof event.text === 'string') onDelta(event.text);
    if (event.type === 'run.failed') {
      throw new Error(typeof event.message === 'string' ? event.message : 'The reply failed.');
    }
    return event.type === 'run.completed';
  }
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        if (readLine(buffer + decoder.decode())) return;
        throw new Error('The connection closed before the reply finished.');
      }
      buffer += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (readLine(line)) return;
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // The connection can already have been aborted.
    } finally {
      reader.releaseLock();
    }
  }
}
