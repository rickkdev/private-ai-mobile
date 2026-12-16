export type Provider = 'preview' | 'venice' | 'nous';
export type Message = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  status?: 'streaming' | 'complete' | 'stopped' | 'failed';
};
export type Bot = {
  id: string;
  name: string;
  instructions: string;
  provider: Provider;
  draft: string;
  messages: Message[];
  updatedAt: number;
};

export const providers = { preview: 'Local preview', venice: 'Venice', nous: 'Nous Portal' } as const;
export const maxMessageLength = 4000;

export function restoreBots(serialized: string | null): Bot[] {
  if (!serialized) return [];
  const bots: Bot[] = JSON.parse(serialized);
  return bots.map((bot) => ({
    ...bot,
    messages: bot.messages.map((message) =>
      message.status === 'streaming' ? { ...message, status: 'stopped' } : message),
  }));
}

export function startTurn(bot: Bot, turnId: string, now: number): Bot {
  return {
    ...bot,
    draft: '',
    updatedAt: now,
    messages: [
      ...bot.messages,
      { id: turnId, role: 'user', content: bot.draft.trim() },
      { id: `${turnId}-reply`, role: 'assistant', content: '', status: 'streaming' },
    ],
  };
}

export function updateReply(bot: Bot, id: string, status: NonNullable<Message['status']>, delta = ''): Bot {
  return {
    ...bot,
    messages: bot.messages.map((message) => message.id === id && message.status === 'streaming'
      ? { ...message, content: message.content + delta, status }
      : message),
  };
}

export function chatContext(bot: Bot) {
  const messages: { role: 'system' | 'user' | 'assistant'; content: string }[] = [];
  let units = 0;
  for (let index = bot.messages.length - 1; index >= 0 && messages.length < 40; index--) {
    const message = bot.messages[index];
    if (message.role === 'assistant' && message.status !== 'complete') continue;
    const content = message.content.slice(0, maxMessageLength);
    units += content.length;
    if (units > 28_000) break;
    messages.unshift({ role: message.role, content });
  }
  if (messages[0]?.role === 'assistant') messages.shift();
  if (bot.instructions.trim()) messages.unshift({ role: 'system', content: bot.instructions.trim() });
  return messages;
}
