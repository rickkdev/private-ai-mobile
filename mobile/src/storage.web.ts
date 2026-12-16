const botsKey = 'private-ai.bots.v1';

export function loadBots() {
  return window.localStorage.getItem(botsKey);
}

export function saveBots(serialized: string) {
  window.localStorage.setItem(botsKey, serialized);
}
