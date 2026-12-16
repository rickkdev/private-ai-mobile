import { fetch as expoFetch } from 'expo/fetch';
import { useRef, useState } from 'react';
import {
  ActivityIndicator, Keyboard, KeyboardAvoidingView, Platform, Pressable,
  ScrollView, StatusBar, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  type Bot, type Message, type Provider, chatContext, maxMessageLength,
  providers, restoreBots, startTurn, updateReply,
} from './src/conversations';
import { type Language, appendDictation, languages } from './src/dictationState';
import { loadBots, saveBots } from './src/storage';
import { consumeReply, previewReply } from './src/stream';
import { useDictation } from './src/useDictation';

const palette = {
  bg: '#101212', panel: '#191C1B', border: '#2A312E', ink: '#F2F6F2',
  muted: '#A3B1A9', accent: '#B9F4CB', accentInk: '#13241A', danger: '#FFB6AF',
};

const api = (process.env.EXPO_PUBLIC_PRIVATE_AI_API_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');
const request = Platform.OS === 'web' ? globalThis.fetch : expoFetch;
let sequence = 0;
const newId = () => `${Date.now().toString(36)}-${(++sequence).toString(36)}`;

function Button({ label, onPress, primary = false, disabled = false }: {
  label: string; onPress: () => void; primary?: boolean; disabled?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.button, primary && styles.primary, disabled && styles.disabled, pressed && styles.pressed]}>
      <Text style={[styles.buttonLabel, primary && styles.primaryLabel]}>{label}</Text>
    </Pressable>
  );
}

function Bubble({ message, bot }: { message: Message; bot: Bot }) {
  const mine = message.role === 'user';
  return (
    <View style={[styles.bubble, mine && styles.mine]}>
      <Text style={styles.overline}>{mine ? 'YOU' : bot.name}</Text>
      {message.content ? <Text selectable style={styles.message}>{message.content}</Text> : null}
      {message.status === 'streaming' && !message.content
        ? <ActivityIndicator accessibilityLabel="Waiting for reply" color={palette.accent} style={styles.spinner} /> : null}
      {message.status === 'stopped' || message.status === 'failed'
        ? <Text style={styles.muted}>{message.status === 'stopped' ? 'Reply stopped' : 'Reply incomplete'}</Text> : null}
    </View>
  );
}

function DictationControls({ dictation }: { dictation: ReturnType<typeof useDictation> }) {
  const { supported, language, capture, error, deviceLanguage, seconds } = dictation;
  if (!supported) return <Text style={styles.muted}>On-device dictation requires a supported iPhone with iOS 26+.</Text>;
  let status = '';
  if (capture?.phase === 'preparing') status = 'Preparing dictation…';
  if (capture?.phase === 'assets') status = `Installing language assets… ${Math.round(capture.fraction * 100)}%`;
  if (capture?.phase === 'recording') status = `Recording · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  if (capture?.phase === 'finalizing') status = 'Finalizing text…';
  return (
    <View style={styles.dictation}>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {status ? <Text accessibilityRole={capture?.phase === 'assets' ? 'progressbar' : 'text'} style={styles.overline}>{status}</Text> : null}
      {capture?.text ? <ScrollView style={styles.liveText}><Text style={styles.message}>{capture.text}</Text></ScrollView> : null}
      <View style={styles.options}>
        {capture ? (
          <>
            {capture.phase === 'recording' && <Button label="Stop dictation" onPress={() => void dictation.stop()} />}
            <Button label="Cancel dictation" onPress={() => dictation.cancel()} />
          </>
        ) : (
          <>
            <Button label={error ? 'Retry mic' : 'Mic'} onPress={() => void dictation.start()} />
            <View accessibilityRole="radiogroup" accessibilityLabel="Dictation language" style={styles.options}>
              {(Object.keys(languages) as Language[]).map((value) => (
                <Pressable key={value} accessibilityRole="radio" accessibilityState={{ checked: value === language }}
                  style={[styles.button, value === language && styles.primary]} onPress={() => dictation.setLanguage(value)}>
                  <Text style={[styles.buttonLabel, value === language && styles.primaryLabel]}>
                    {value === 'device' && deviceLanguage ? `Device (${deviceLanguage})` : languages[value]}
                  </Text>
                </Pressable>
              ))}
            </View>
          </>
        )}
      </View>
    </View>
  );
}

function Conversation({ bot, error, onBack, onDraft, onDictated, onSend, onStop }: {
  bot: Bot; error?: string; onBack: () => void; onDraft: (text: string) => void; onDictated: (text: string) => boolean;
  onSend: () => void; onStop: () => void;
}) {
  const scroll = useRef<ScrollView>(null);
  const following = useRef(true);
  const streaming = bot.messages.at(-1)?.status === 'streaming';
  const dictation = useDictation((text) => {
    if (onDictated(text)) dictation.setError('Some dictation did not fit in the draft. Edit the draft before trying again.');
  });
  const followReply = () => {
    if (following.current) scroll.current?.scrollToEnd({ animated: false });
  };
  return (
    <>
      <View style={styles.topbar}>
        <Button label="← Bots" onPress={onBack} />
        <View style={styles.threadTitle}>
          <Text numberOfLines={1} style={styles.title}>{bot.name}</Text>
          <Text style={styles.muted}>{providers[bot.provider]}</Text>
        </View>
      </View>
      <ScrollView ref={scroll} style={styles.scroll} contentContainerStyle={styles.history}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" scrollEventThrottle={32}
        onLayout={followReply} onContentSizeChange={followReply} onScroll={({ nativeEvent: event }) => {
          following.current = event.contentSize.height - event.layoutMeasurement.height - event.contentOffset.y < 72;
        }}>
        {bot.messages.length ? bot.messages.map((message) => <Bubble key={message.id} message={message} bot={bot} />) : (
          <View style={styles.emptyThread}>
            <Text style={styles.overline}>NEW CONVERSATION</Text>
            <Text style={styles.heading}>Talk to {bot.name}.</Text>
            {bot.instructions ? <Text style={styles.body}>{bot.instructions}</Text> : null}
          </View>
        )}
      </ScrollView>
      <View style={styles.composer}>
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        <TextInput accessibilityLabel="Message" multiline maxLength={maxMessageLength} onChangeText={onDraft}
          placeholder={`Message ${bot.name}…`} placeholderTextColor={palette.muted} value={bot.draft}
          style={[styles.input, styles.composerInput]} />
        <DictationControls dictation={dictation} />
        <View style={styles.actions}>
          <Text style={[styles.muted, styles.grow]}>{streaming ? 'Streaming reply…' : 'Drafts stay on this device'}</Text>
          {streaming
            ? <Button label="Stop reply" onPress={onStop} />
            : <Button label="Send" primary disabled={!bot.draft.trim() || !!dictation.capture} onPress={() => {
              following.current = true;
              onSend();
            }} />}
        </View>
      </View>
    </>
  );
}

function CreateBot({ onBack, onCreate }: {
  onBack: () => void; onCreate: (name: string, instructions: string, provider: Provider) => void;
}) {
  const [name, setName] = useState('');
  const [instructions, setInstructions] = useState('');
  const [provider, setProvider] = useState<Provider>('preview');
  return (
    <>
      <View style={styles.topbar}><Button label="← Bots" onPress={onBack} /></View>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
        <Text style={styles.overline}>YOUR AI WORKSPACE</Text>
        <Text style={styles.heading}>Create a bot</Text>
        <Text style={styles.body}>Give it a topic or a job. You can return to the same conversation anytime.</Text>
        <Text style={styles.fieldLabel}>Name</Text>
        <TextInput accessibilityLabel="Bot name" value={name} onChangeText={setName} maxLength={60}
          placeholder="e.g. Weekend planner" placeholderTextColor={palette.muted} style={styles.input} />
        <Text style={styles.fieldLabel}>Instructions · optional</Text>
        <TextInput accessibilityLabel="Instructions" value={instructions} onChangeText={setInstructions} maxLength={2000}
          placeholder="What should this bot help with?" placeholderTextColor={palette.muted} multiline
          style={[styles.input, styles.instructions]} />
        <Text style={styles.fieldLabel}>Provider</Text>
        <View accessibilityRole="radiogroup" style={styles.options}>
          {(Object.keys(providers) as Provider[]).map((value) => (
            <Pressable key={value} accessibilityRole="radio" accessibilityState={{ checked: value === provider }}
              style={[styles.button, value === provider && styles.primary]} onPress={() => setProvider(value)}>
              <Text style={[styles.buttonLabel, value === provider && styles.primaryLabel]}>{providers[value]}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.muted}>{provider === 'preview' ? 'An example stream. No conversation text goes to an AI provider.'
          : `Sending a message shares text, recent context and bot instructions with ${providers[provider]}. The Worker needs a key.`}</Text>
        <Button label="Create bot" primary disabled={!name.trim()} onPress={() => onCreate(name.trim(), instructions.trim(), provider)} />
      </ScrollView>
    </>
  );
}

function Workspace() {
  const [initial] = useState(() => {
    try {
      return { bots: restoreBots(loadBots()), error: '' };
    } catch {
      return { bots: [], error: 'Could not read local conversations. Reopen the app to try again.' };
    }
  });
  const [bots, setBots] = useState(initial.bots);
  const saved = useRef(initial.bots);
  const [storageError, setStorageError] = useState(initial.error);
  const [screen, setScreen] = useState<'list' | 'create' | 'thread'>('list');
  const [selected, setSelected] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const runs = useRef(new Map<string, AbortController>());
  const bot = bots.find((candidate) => candidate.id === selected);

  function store(next: Bot[]) {
    if (initial.error) return false;
    try {
      saveBots(JSON.stringify(next));
      setStorageError('');
    } catch {
      setStorageError('Changes could not be saved to this device.');
      return false;
    }
    saved.current = next;
    setBots(next);
    return true;
  }

  function change(id: string, update: (current: Bot) => Bot) {
    return store(saved.current.map((item) => item.id === id ? update(item) : item));
  }

  async function send(id: string) {
    const current = saved.current.find((item) => item.id === id);
    if (!current?.draft.trim() || runs.current.has(id)) return;
    const turnId = newId();
    const replyId = `${turnId}-reply`;
    const next = startTurn(current, turnId, Date.now());
    if (!change(id, () => next)) return;
    Keyboard.dismiss();
    const controller = new AbortController();
    runs.current.set(id, controller);
    setErrors((previous) => ({ ...previous, [id]: '' }));
    const onDelta = (text: string) => {
      if (!controller.signal.aborted) change(id, (item) => updateReply(item, replyId, 'streaming', text));
    };
    try {
      if (next.provider === 'preview' && Platform.OS !== 'web' && !process.env.EXPO_PUBLIC_PRIVATE_AI_API_URL) {
        await previewReply(controller.signal, onDelta);
      } else {
        const response = await request(`${api}/chat`, {
          method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: next.provider, messages: chatContext(next) }),
        });
        if (!response.ok || !response.body) {
          throw new Error(response.status === 503 ? 'No provider key is configured on the Worker.' : `Could not start the reply (HTTP ${response.status}).`);
        }
        await consumeReply(response.body, onDelta);
      }
      if (!controller.signal.aborted) change(id, (item) => updateReply(item, replyId, 'complete'));
    } catch (error) {
      if (!controller.signal.aborted) {
        change(id, (item) => updateReply(item, replyId, 'failed'));
        setErrors((previous) => ({ ...previous, [id]: error instanceof Error ? error.message : 'The reply failed.' }));
      }
    } finally {
      if (runs.current.get(id) === controller) runs.current.delete(id);
    }
  }

  function stop(id: string) {
    runs.current.get(id)?.abort();
    runs.current.delete(id);
    change(id, (item) => {
      const reply = item.messages.at(-1);
      return reply?.status === 'streaming' ? updateReply(item, reply.id, 'stopped') : item;
    });
  }

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.page}>
        {storageError ? <Text accessibilityRole="alert" style={styles.globalError}>{storageError}</Text> : null}
        {screen === 'thread' && bot ? (
          <Conversation key={bot.id} bot={bot} error={errors[bot.id]} onBack={() => setScreen('list')}
            onDraft={(draft) => change(bot.id, (item) => ({ ...item, draft }))}
            onDictated={(text) => {
              const current = saved.current.find((item) => item.id === bot.id);
              if (!current) return false;
              const { draft, overflow } = appendDictation(current.draft, text, maxMessageLength);
              return change(bot.id, (item) => ({ ...item, draft })) && overflow;
            }}
            onSend={() => void send(bot.id)} onStop={() => stop(bot.id)} />
        ) : screen === 'create' ? (
          <CreateBot onBack={() => setScreen('list')} onCreate={(name, instructions, provider) => {
            const id = newId();
            if (!store([...saved.current, { id, name, instructions, provider, draft: '', messages: [], updatedAt: Date.now() }])) return;
            Keyboard.dismiss();
            setSelected(id);
            setScreen('thread');
          }} />
        ) : (
          <>
            <View style={styles.topbar}><Text style={[styles.brand, styles.grow]}>Private AI</Text>
              <Button label="+ New bot" primary disabled={!!initial.error} onPress={() => setScreen('create')} />
            </View>
            <ScrollView style={styles.scroll} contentContainerStyle={styles.form}>
              <Text style={styles.overline}>YOUR AI WORKSPACE</Text>
              <Text style={styles.heading}>Your bots</Text>
              <Text style={styles.body}>Separate topics, conversations and drafts.</Text>
              {bots.length ? [...bots].sort((a, b) => b.updatedAt - a.updatedAt).map((item) => (
                <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`Open ${item.name}`}
                  style={({ pressed }) => [styles.botRow, pressed && styles.pressed]}
                  onPress={() => { setSelected(item.id); setScreen('thread'); }}>
                  <View style={styles.avatar}><Text style={styles.avatarLabel}>{Array.from(item.name)[0]?.toUpperCase()}</Text></View>
                  <View style={styles.grow}>
                    <Text style={styles.title} numberOfLines={1}>{item.name}</Text>
                    <Text style={styles.muted} numberOfLines={1}>
                      {item.draft ? `Draft: ${item.draft}` : item.messages.at(-1)?.content || providers[item.provider]}
                    </Text>
                  </View>
                  <Text style={styles.muted}>›</Text>
                </Pressable>
              )) : (
                <View style={styles.emptyCard}>
                  <Text style={styles.title}>Make space for a topic.</Text>
                  <Text style={styles.muted}>Create a bot for something you want to come back to.</Text>
                </View>
              )}
            </ScrollView>
          </>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export default function App() {
  return <SafeAreaProvider><Workspace /></SafeAreaProvider>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: palette.bg },
  page: { flex: 1, alignSelf: 'center', width: '100%', maxWidth: 740 },
  scroll: { flex: 1 },
  topbar: { flexDirection: 'row', alignItems: 'center', gap: 16, padding: 16, borderBottomWidth: 1, borderColor: palette.border },
  brand: { color: palette.ink, fontSize: 20, fontWeight: '800' },
  threadTitle: { flex: 1, gap: 2 },
  title: { color: palette.ink, fontWeight: '700', fontSize: 17 },
  heading: { color: palette.ink, fontSize: 34, fontWeight: '800', letterSpacing: -1 },
  body: { color: palette.muted, fontSize: 16, lineHeight: 24 },
  muted: { color: palette.muted, fontSize: 13, lineHeight: 19 },
  overline: { color: palette.accent, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  form: { padding: 20, gap: 14 },
  botRow: { alignItems: 'center', flexDirection: 'row', gap: 12, padding: 14, backgroundColor: palette.panel, borderColor: palette.border, borderWidth: 1, borderRadius: 14 },
  grow: { flex: 1 },
  avatar: { height: 42, width: 42, borderRadius: 12, backgroundColor: palette.accent, justifyContent: 'center', alignItems: 'center' },
  avatarLabel: { color: palette.accentInk, fontWeight: '800', fontSize: 18 },
  emptyCard: { marginTop: 8, borderRadius: 16, borderWidth: 1, borderColor: palette.border, padding: 20, gap: 8, backgroundColor: palette.panel },
  emptyThread: { paddingVertical: 36, gap: 8 },
  button: { alignSelf: 'flex-start', minHeight: 44, borderRadius: 10, borderColor: palette.border, borderWidth: 1, paddingHorizontal: 14, justifyContent: 'center', backgroundColor: palette.panel },
  buttonLabel: { color: palette.ink, fontWeight: '700', fontSize: 14 },
  primary: { backgroundColor: palette.accent, borderColor: palette.accent },
  primaryLabel: { color: palette.accentInk },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.75 },
  fieldLabel: { color: palette.ink, fontSize: 14, fontWeight: '700', marginTop: 8 },
  input: { color: palette.ink, minHeight: 48, padding: 12, borderRadius: 10, fontSize: 16, lineHeight: 21, backgroundColor: palette.panel, borderWidth: 1, borderColor: palette.border },
  instructions: { minHeight: 96, textAlignVertical: 'top' },
  options: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  history: { padding: 18, gap: 12 },
  bubble: { alignSelf: 'flex-start', maxWidth: '90%', gap: 6, backgroundColor: palette.panel, borderRadius: 16, padding: 12, borderWidth: 1, borderColor: palette.border },
  mine: { alignSelf: 'flex-end', backgroundColor: '#1D2D24' },
  message: { color: palette.ink, fontSize: 16, lineHeight: 23 },
  spinner: { alignSelf: 'flex-start', marginVertical: 4 },
  composer: { gap: 10, padding: 14, borderTopWidth: 1, borderColor: palette.border },
  composerInput: { maxHeight: 124, textAlignVertical: 'top' },
  dictation: { gap: 8 },
  liveText: { maxHeight: 96 },
  actions: { gap: 8, flexDirection: 'row', alignItems: 'center' },
  error: { color: palette.danger, fontSize: 13 },
  globalError: { color: palette.danger, fontSize: 13, padding: 10 },
});
