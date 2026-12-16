import Storage from 'expo-sqlite/kv-store';

const botsKey = 'private-ai.bots.v1';

export function loadBots() {
  return Storage.getItemSync(botsKey);
}

export function saveBots(serialized: string) {
  Storage.setItemSync(botsKey, serialized);
}
