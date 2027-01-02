import { requireNativeModule } from 'expo';

import { createVoiceTyping, type VoiceEngine } from './voice-typing';

type Subscription = { remove(): void };
const native = requireNativeModule<Omit<VoiceEngine, 'onText' | 'onLost' | 'onDownload'> & {
  addListener(event: 'onText', listener: (heard: { text: string; soft: number }) => void): Subscription;
  addListener(event: 'onLost', listener: () => void): Subscription;
  addListener(event: 'onDownload', listener: (event: { fraction: number }) => void): Subscription;
  addListener(event: 'onLevel', listener: (event: { level: number }) => void): Subscription;
}>('VoiceTyping');

/** The app's one voice typing, because the phone has one microphone. */
export const voiceTyping = createVoiceTyping({
  missingBytes: () => native.missingBytes(),
  download: () => native.download(),
  askMicrophone: () => native.askMicrophone(),
  start: (context) => native.start(context),
  finish: () => native.finish(),
  rewrite: (language) => native.rewrite(language),
  forget: () => native.forget(),
  onText: (listener) => { native.addListener('onText', listener); },
  onLost: (listener) => { native.addListener('onLost', listener); },
  onDownload: (listener) => { native.addListener('onDownload', ({ fraction }) => listener(fraction)); },
});

/** How loud the microphone is, from 0 to 1, about ten times a second. Apart from the state: only the bars draw it. */
export function onVoiceLevel(listener: (level: number) => void): () => void {
  const subscription = native.addListener('onLevel', ({ level }) => listener(level));
  return () => subscription.remove();
}
