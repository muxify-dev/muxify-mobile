/** The languages that Auto chooses from, in the order "Heard as" shows them. */
export const VOICE_LANGUAGES = ['ru', 'en', 'es'] as const;
export type VoiceLanguage = (typeof VOICE_LANGUAGES)[number];

/** Words of this work that a recognizer of everyday speech gets wrong. TinyASR takes 32 at most. */
const WORDS = [
  'Muxify', 'tmux', 'Claude', 'Codex', 'GitHub', 'pull request', 'merge', 'rebase', 'commit', 'branch', 'worktree',
  'master', 'push', 'deploy', 'build', 'CI', 'API', 'TypeScript', 'Swift', 'JSON', 'refactor', 'lint', 'debug', 'log',
];

/** The phone's speech code: the microphone, the recognizer and its files. */
export interface VoiceEngine {
  /** What must still be downloaded, in bytes. */
  missingBytes(): Promise<number>;
  download(): Promise<void>;
  /** Asks iOS, which asks the user once. */
  askMicrophone(): Promise<boolean>;
  start(context: string): Promise<void>;
  /** Closes the microphone and gives the final text. The sound stays in memory until `forget`. */
  finish(): Promise<{ text: string; language: string }>;
  rewrite(language: VoiceLanguage): Promise<string>;
  /** Closes the microphone and drops the sound. */
  forget(): Promise<void>;
  onText(listener: (heard: { text: string; soft: number }) => void): void;
  /** iOS took the microphone away, or the recording is as long as one can be. */
  onLost(listener: () => void): void;
  onDownload(listener: (fraction: number) => void): void;
}

/** The Draft that the speech goes into: the Composer of one Host, and a Pane. */
export interface VoiceDrafts {
  draft(paneId: string): { readonly text: string };
  edit(paneId: string, text: string): void;
  subscribe(listener: () => void): () => void;
}
interface Target { readonly drafts: VoiceDrafts; readonly paneId: string }

/** `before` is the Draft as it was, and `text` the Draft with the speech after it, as voice typing last wrote it. */
interface Writing extends Target { readonly before: string; readonly text: string }

export type VoiceState =
  | { readonly kind: 'idle' }
  /** The files are not here. The user chooses whether to download them. */
  | (Target & { readonly kind: 'offer'; readonly bytes: number })
  | (Target & { readonly kind: 'downloading'; readonly fraction: number })
  | (Writing & { readonly kind: 'starting' })
  /** The last `soft` characters can still change. */
  | (Writing & { readonly kind: 'listening'; readonly soft: number })
  | (Writing & { readonly kind: 'finishing' })
  /** The text is in the Draft, and the same sound can be written again in another language. */
  | (Writing & {
    readonly kind: 'heard'; readonly language: VoiceLanguage; readonly rewriting: boolean;
    /** The language that the user picked last and that gave no words, so the text stayed. */
    readonly noWordsIn: VoiceLanguage | null;
  })
  | (Target & { readonly kind: 'problem'; readonly problem: 'no-permission' | 'no-download' | 'nothing-heard' | 'failed' });

const IDLE: VoiceState = { kind: 'idle' };

/** Speech goes after what the Draft holds, with one space between them. */
const after = (before: string, speech: string) =>
  speech === '' ? before : before === '' || /\s$/.test(before) ? before + speech : `${before} ${speech}`;

/** TinyASR can lose words in its last step. The user agreed to what the screen showed, so a much shorter text does not replace it. */
function settled(preview: string, final: string): string {
  const count = (text: string) => text.split(/\s+/).filter(Boolean).length;
  return count(final) < 0.8 * count(preview) ? preview : final;
}

const isLanguage = (code: string): code is VoiceLanguage => (VOICE_LANGUAGES as readonly string[]).includes(code);

export type VoiceTyping = ReturnType<typeof createVoiceTyping>;

/**
 * Voice typing: speech that becomes text in one Draft. One recording at a time,
 * for the whole app, because there is one microphone.
 *
 * It writes only into the Draft and never sends. A change of the Draft that it
 * did not make (the user types, sends or pastes) ends it and keeps the text.
 */
export function createVoiceTyping(engine: VoiceEngine) {
  let state: VoiceState = IDLE;
  /** The step that is under way. An answer for an older one comes too late, and is dropped. */
  let step = 0;
  let unwatch = () => {};
  const listeners = new Set<() => void>();

  function set(next: VoiceState) {
    state = next;
    for (const listener of [...listeners]) listener();
  }

  function reset(next: VoiceState = IDLE) {
    step += 1;
    unwatch();
    unwatch = () => {};
    set(next);
  }

  /** Ends with the Draft as it is. */
  function drop(next: VoiceState = IDLE) {
    reset(next);
    void engine.forget().catch(() => {});
  }

  function watch(target: Target) {
    unwatch();
    unwatch = target.drafts.subscribe(() => {
      if ('text' in state && target.drafts.draft(target.paneId).text !== state.text) drop();
    });
  }

  /** Writes the speech into the Draft. The state takes the text first, so that the watch knows the change as its own. */
  function write<S extends VoiceState & Writing>(next: S) {
    set(next);
    next.drafts.edit(next.paneId, next.text);
  }

  const isAt = (drafts: VoiceDrafts, paneId: string) =>
    state.kind !== 'idle' && state.drafts === drafts && state.paneId === paneId;

  async function listen({ drafts, paneId }: Target) {
    const before = drafts.draft(paneId).text;
    reset({ kind: 'starting', drafts, paneId, before, text: before });
    watch({ drafts, paneId });
    const mine = step;
    try {
      const allowed = await engine.askMicrophone();
      if (mine !== step) return;
      if (!allowed) return reset({ kind: 'problem', drafts, paneId, problem: 'no-permission' });
      await engine.start(WORDS.join(', '));
      // Ended while iOS opened the microphone: what ended it asked to forget before there was a recording.
      if (mine !== step) {
        if (state.kind !== 'starting' && state.kind !== 'listening') void engine.forget().catch(() => {});
        return;
      }
      set({ kind: 'listening', drafts, paneId, before, text: before, soft: 0 });
    } catch {
      if (mine === step) drop({ kind: 'problem', drafts, paneId, problem: 'failed' });
    }
  }

  /** The last end of a recording: done when its final text is in the Draft. */
  let ending = Promise.resolve();

  /** Ends the recording. While one ends already, waits for its final text. */
  async function finish() {
    if (state.kind === 'starting') return drop();
    if (state.kind === 'listening') ending = end(state);
    await ending;
  }

  async function end({ drafts, paneId, before, text }: Writing) {
    step += 1;
    const mine = step;
    set({ kind: 'finishing', drafts, paneId, before, text });
    try {
      const heard = await engine.finish();
      if (mine !== step) return;
      const preview = text.slice(before.length).trim();
      if ((heard.text === '' && preview === '') || !isLanguage(heard.language)) {
        write({ kind: 'finishing', drafts, paneId, before, text: before });
        return drop({ kind: 'problem', drafts, paneId, problem: 'nothing-heard' });
      }
      write({ kind: 'heard', drafts, paneId, before, text: after(before, settled(preview, heard.text)), language: heard.language, rewriting: false, noWordsIn: null });
    } catch {
      if (mine === step) drop({ kind: 'problem', drafts, paneId, problem: 'failed' });
    }
  }

  engine.onText(({ text: speech, soft }) => {
    if (state.kind === 'listening') write({ ...state, text: after(state.before, speech), soft });
  });
  engine.onLost(() => { void finish(); });
  engine.onDownload((fraction) => {
    if (state.kind === 'downloading') set({ ...state, fraction });
  });

  const api = {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    state: (): VoiceState => state,

    /** The microphone button: starts here, or ends the recording that runs here. */
    async tap(drafts: VoiceDrafts, paneId: string) {
      if (isAt(drafts, paneId)) {
        if (state.kind === 'starting' || state.kind === 'listening') return finish();
        if (state.kind === 'finishing' || state.kind === 'downloading') return;
      }
      // One download serves every Pane: its line moves to this one.
      if (state.kind === 'downloading') return set({ ...state, drafts, paneId });
      if (state.kind === 'listening' || state.kind === 'finishing') await finish();
      reset();
      const mine = step;
      const bytes = await engine.missingBytes().catch(() => 0);
      if (mine !== step) return;
      if (bytes > 0) return reset({ kind: 'offer', drafts, paneId, bytes });
      await listen({ drafts, paneId });
    },

    /** The answer to the offer. */
    async download() {
      if (state.kind !== 'offer') return;
      reset({ kind: 'downloading', drafts: state.drafts, paneId: state.paneId, fraction: 0 });
      const arrived = await engine.download().then(() => true, () => false);
      // The line can have moved to another Pane. Recording does not start by itself: the user can have put the phone down.
      const now = api.state();
      if (now.kind !== 'downloading') return;
      reset(arrived ? IDLE : { kind: 'problem', drafts: now.drafts, paneId: now.paneId, problem: 'no-download' });
    },

    finish,

    /** Throws the recording away: the Draft is as it was before it. */
    cancel() {
      if (state.kind !== 'starting' && state.kind !== 'listening' && state.kind !== 'finishing') return;
      const { drafts, paneId, before } = state;
      drop();
      drafts.edit(paneId, before);
    },

    /** Writes the same recording again in another language. */
    async rewrite(language: VoiceLanguage) {
      if (state.kind !== 'heard' || state.rewriting || state.language === language) return;
      const heard = state;
      step += 1;
      const mine = step;
      set({ ...heard, language, rewriting: true, noWordsIn: null });
      try {
        const speech = await engine.rewrite(language);
        if (mine !== step) return;
        if (speech === '') set({ ...heard, noWordsIn: language });
        else write({ ...heard, language, text: after(heard.before, speech), rewriting: false, noWordsIn: null });
      } catch {
        if (mine === step) set({ ...heard, noWordsIn: language });
      }
    },

    /** The Pane's Composer goes away, or the app does: what the user said stays in the Draft. */
    async leave(drafts: VoiceDrafts, paneId: string) {
      if (!isAt(drafts, paneId) || state.kind === 'downloading') return;
      if (state.kind === 'listening' || state.kind === 'finishing') {
        await finish();
        // The user came back, threw that recording away and started a new one.
        const now = api.state();
        if (now.kind === 'starting' || now.kind === 'listening') return;
      }
      if (isAt(drafts, paneId)) drop();
    },

    /** Closes the offer, or the line that says a problem. */
    dismiss() {
      if (state.kind === 'offer' || state.kind === 'problem') reset();
    },
  };
  return api;
}
