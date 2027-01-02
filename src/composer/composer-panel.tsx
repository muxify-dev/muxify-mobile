import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { File } from 'expo-file-system';
import { Image } from 'expo-image';
import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import { Button, Host, Image as SwiftImage, Menu } from '@expo/ui/swift-ui';
import {
  accessibilityLabel, buttonStyle, contentShape, disabled as offWhen, frame, glassEffect, shapes,
} from '@expo/ui/swift-ui/modifiers';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { ActivityIndicator, Alert, AppState, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, type ColorValue } from 'react-native';

import type { SendOff } from '@/chat/send-off';
import type { StopButton } from '@/chat/stop';
import type { Appearance } from '@/constants/app-theme';
import { deviceScrollLog } from '@/diagnostics/device-scroll-log';
import type { InputNoticeCopy } from '@/lib/input-notice-copy';
import { voiceTyping } from '@/voice/device-voice';
import { HeardAs, LANGUAGE_NAMES, VoiceBars } from '@/voice/voice-controls';
import { busy, type ChatConversation, type Composer } from './composer';
import { ComposerInput, nativePaste, type ComposerInputRef } from './native-input';
import { stageFile } from './staging';

/** The Chat View's field grows with its text up to this many lines, then scrolls, as Messages does. */
const DOCKED_MAX_LINES = 10;
/** The Terminal View's field stops at fewer lines, so that more of the terminal stays in sight. */
const TERMINAL_MAX_LINES = 3;
/** One body line and the field's insets, until the field reports what its text needs. */
const ONE_LINE = 38;
/** The docked field with one line: the line and the field's hairline edge. ＋ is a circle of this size, level with it. */
const ONE_LINE_FIELD = ONE_LINE + 2 * StyleSheet.hairlineWidth;
/** The round button and the margin around it, in the docked field's bottom trailing corner. */
const ROUND = 30;
const ROUND_MARGIN = 4;
/** The microphone, and the bars that take its place, left of the round button. */
const MICROPHONE = 34;

/**
 * The Composer: where a message for a Pane is prepared before it is sent.
 *
 * A Liquid Glass card above the Key Row, drawn in the app's Appearance rather
 * than the phone's — the glass is told which one, the same way the Banner is,
 * since left alone it follows the phone's setting and a light phone would put
 * a white card over a dark terminal — and its text in the chrome's system
 * colours. See appearanceFor.
 *
 * In both views it is a message bar as iOS draws one: ＋ for the
 * Attachments, a growing field, and a round Send. The Chat View docks it
 * under the chat, always there, as the chat's input; the Terminal View shows
 * it while Compose has it open. It is the same Draft, so text started in one
 * view is there in the other.
 */
export function ComposerPanel({ chooseSession, composer, paneId, connected, held: heldKeys, onHeld, palette, appearance, inputRef, docked = false, sendOff = null, conversation = null, stop = null, onKeyboardUser, onWantsFocusAgain }: {
  composer: Composer;
  paneId: string;
  connected: boolean;
  chooseSession?: () => void;
  /** The Pane's held keys, which can hold this Draft's message. Null when the Pane holds none. */
  held: InputNoticeCopy | null;
  onHeld(action: 'send' | 'compose' | 'discard'): void;
  palette: Appearance;
  /** The app's Appearance, not the phone's: the glass and keyboard match it. */
  appearance: 'light' | 'dark';
  inputRef: RefObject<ComposerInputRef | null>;
  /**
   * Under the Chat View rather than opened from Options. The screen gives it
   * the keyboard by the Pane's rule (a keyboard wanted up, or a physical one),
   * and it takes the keyboard back after a Send, where the open Composer takes
   * it at once.
   */
  docked?: boolean;
  /** Why Send is off now, or null. The Draft stays as it is. A tap on its line can take the user to the answer. */
  sendOff?: SendOff | null;
  /** The Pane's Agent conversation, under the Chat View: a Send there is a Pending Message until the Agent's Transcript has it. */
  conversation?: ChatConversation | null;
  /**
   * Stop for the Pane's running turn, under the Chat View: the docked field's round button while it holds nothing to send.
   * `button` null: Stop is not on offer.
   */
  stop?: { button: StopButton; onStop(): void } | null;
  /** The user put the keyboard up in the docked field or took it down. Not said while a picker or a preview of this panel covers the field. */
  onKeyboardUser?(up: boolean): void;
  /**
   * The field can take the keyboard: it is on screen for the first time, or it is free again after a Send, a picker
   * or a preview took the keyboard from it. The panel never moves the keyboard itself: the screen asks its keyboard
   * rule again, and the rule focuses the field only if it wants it.
   */
  onWantsFocusAgain?(): void;
}) {
  const draft = useSyncExternalStore(composer.subscribe, () => composer.draft(paneId));
  const [eventCount, setEventCount] = useState(0);
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [preview, setPreview] = useState<string>();
  const [inputHeight, setInputHeight] = useState(ONE_LINE);
  const { phase } = draft;
  const bubbles = useSyncExternalStore(composer.subscribe, () => composer.pending(paneId));
  const pasting = bubbles.some((one) => one.at === 'pending' && one.lane.kind === 'paste' && one.took === null);
  // A Say that the Lane could not settle waits for the user: Send it again, take its text back to the input, or drop it.
  const heldSay = bubbles.find((one) => one.at === 'held') ?? null;
  const anyVoice = useSyncExternalStore(voiceTyping.subscribe, voiceTyping.state);
  const voice = anyVoice.kind !== 'idle' && anyVoice.drafts === composer && anyVoice.paneId === paneId ? anyVoice : null;
  const recording = voice?.kind === 'starting' || voice?.kind === 'listening' || voice?.kind === 'finishing';
  useEffect(() => {
    // Not for "inactive": iOS asks for the microphone over the app.
    const away = AppState.addEventListener('change', (next) => { if (next === 'background') void voiceTyping.leave(composer, paneId); });
    return () => {
      away.remove();
      void voiceTyping.leave(composer, paneId);
    };
  }, [composer, paneId]);
  const offered = voice?.kind === 'offer' ? voice.bytes : 0;
  useEffect(() => {
    if (offered === 0) return;
    Alert.alert(
      'Download voice typing?',
      `It is ${Math.round(offered / 1e6)} MB, for Russian, English and Spanish. Your voice stays on this ${Platform.OS === 'ios' && Platform.isPad ? 'iPad' : 'iPhone'}.`,
      [{ text: 'Not Now', style: 'cancel', onPress: voiceTyping.dismiss }, { text: 'Download', onPress: () => { void voiceTyping.download(); } }],
    );
  }, [offered]);
  const uploading = phase.kind === 'uploading';
  const locked = busy(draft);
  // An upload keeps its Cancel; its message goes behind the held keys when it ends.
  const held = uploading ? null : heldKeys;
  const ready = connected && !locked && !picking && sendOff === null &&
    (draft.text.trim().length > 0 || draft.attachments.length > 0) &&
    draft.attachments.every((item) => item.phase === 'ready');

  // The field is out of reach while it takes no edit or a picker or preview covers it, so the screen is asked again after.
  // The native field exists only after the screen has mounted it, which comes after the effects of this render.
  const fieldShown = useRef(false);
  const covered = locked || picking || !!preview;
  const wasCovered = useRef(covered);
  useEffect(() => {
    const uncovered = wasCovered.current && !covered;
    wasCovered.current = covered;
    if (uncovered) onWantsFocusAgain?.();
  }, [covered, onWantsFocusAgain]);

  async function pick(kind: 'photos' | 'files') {
    if (picking || locked) return;
    setPicking(true);
    setNotice(undefined);
    try {
      if (kind === 'photos') {
        const result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'], allowsMultipleSelection: true, orderedSelection: true,
          allowsEditing: false, shouldDownloadFromNetwork: true,
        });
        for (const asset of result.assets ?? []) {
          const name = asset.fileName ?? asset.uri.split('/').pop() ?? 'image';
          composer.add(paneId, name, () => stageFile(asset.uri, name, true));
        }
      } else {
        const result = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
        for (const asset of result.assets ?? []) {
          composer.add(paneId, asset.name, () => stageFile(asset.uri, asset.name, asset.mimeType?.startsWith('image/') ?? false));
        }
      }
    } catch {
      setNotice('Couldn’t add the attachment. Try again.');
    } finally {
      setPicking(false);
    }
  }

  // Held keys are news the user must act on, so they come before the Draft's own phase.
  const status = held ? `${held.preview}\n${held.reason}`
    : heldSay ? `Not sent: ${heldSay.text}\nThe Host did not answer, and may have it. Send again gives one message.`
    : phase.kind === 'uploading'
      ? phase.progress && phase.progress.total > 0
        ? `Uploading ${Math.round(100 * phase.progress.sent / phase.progress.total)}%` : 'Preparing upload…'
      : pasting ? (connected ? 'Sending…' : 'The message waits for the Connection.')
        : sendOff?.line;
  // Only the send-off line can take a tap: the other lines say what the Draft does.
  const statusTap = status === sendOff?.line ? sendOff?.toTerminal ?? null : null;
  const voiceLine = voice?.kind === 'downloading' ? `Downloading voice typing, ${Math.round(100 * voice.fraction)}%`
    : voice?.kind === 'problem' ? {
      'no-permission': 'Muxify may not use the microphone. Open Settings',
      'no-download': 'Voice typing did not download. Tap the microphone to try again.',
      'nothing-heard': 'I heard nothing.',
      failed: 'Voice typing stopped. Tap the microphone to try again.',
    }[voice.problem] : voice?.kind === 'heard' && voice.noWordsIn ? `I heard no words in ${LANGUAGE_NAMES[voice.noWordsIn]}.` : null;

  const glass = isGlassEffectAPIAvailable();
  const Card = glass ? GlassView : View;
  const glassProps = glass ? { glassEffectStyle: 'regular' as const, colorScheme: appearance } : {};
  // A tile sitting on the glass, with an edge: over a light terminal the
  // frosted glass and a white tile come out the same near-white, as they do
  // for the Banner.
  const tile = { backgroundColor: palette.rowSurface, borderColor: palette.separator };

  const attachments = draft.attachments.length > 0 ? (
    <ScrollView horizontal style={styles.attachments} keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false}>
      {draft.attachments.map((item) => (
        <View key={item.id} style={[styles.attachment, styles.plain, tile]}>
          <Pressable
            accessibilityLabel={`Preview ${item.name}`}
            disabled={!item.file?.image}
            onPress={() => setPreview(item.file?.uri)}
            style={styles.thumbnail}>
            {item.file?.image
              ? <Image source={{ uri: item.file.uri }} contentFit="cover" style={styles.thumbnail} />
              : <Text numberOfLines={2} style={{ color: palette.toolbarTint, padding: 6 }}>{item.name}</Text>}
            {item.phase === 'preparing' ? <ActivityIndicator style={StyleSheet.absoluteFill} color={palette.secondaryLabel} /> : null}
          </Pressable>
          {item.phase === 'failed' ? (
            <Pressable accessibilityRole="button" onPress={() => composer.retry(paneId, item.id)} style={styles.retry}>
              <Text style={{ color: palette.controlAccent }}>Retry</Text>
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${item.name}`} disabled={locked}
            onPress={() => composer.remove(paneId, item.id)} style={[styles.remove, { backgroundColor: palette.rowSurface }]}>
            <Text style={{ color: palette.toolbarTint, fontSize: 20 }}>×</Text>
          </Pressable>
        </View>
      ))}
    </ScrollView>
  ) : null;
  const input = chooseSession && !draft.text ? (
    <Pressable testID="choose-session" accessibilityRole="button" onPress={chooseSession}
      style={[styles.input, { height: inputHeight, justifyContent: 'center' }]}>
      <Text numberOfLines={1} style={{ color: palette.controlAccent }}>Ended · Choose a Session</Text>
    </Pressable>
  ) : (
    <ComposerInput
      ref={inputRef}
      style={[styles.input, { height: inputHeight }]}
      onLayout={() => {
        if (fieldShown.current) return;
        fieldShown.current = true;
        onWantsFocusAgain?.();
      }}
      value={{ text: draft.text, eventCount }}
      editable={!locked}
      dark={appearance === 'dark'}
      textColor={palette.toolbarTint}
      tintColor={palette.controlAccent}
      // The Terminal View can show more than one Pane, so its empty field names the one that gets the message.
      placeholder={recording ? 'Listening…' : docked ? 'Message' : `Message to Pane ${paneId}`}
      softTail={voice?.kind === 'listening' ? voice.soft : 0}
      enterSends={docked}
      maxLines={docked ? DOCKED_MAX_LINES : TERMINAL_MAX_LINES}
      cornerButton={ROUND + 2 * ROUND_MARGIN}
      cornerWidth={MICROPHONE + ROUND + 2 * ROUND_MARGIN}
      onContentHeight={({ nativeEvent }) => {
        // The Composer's height moves what is above it: a reader of a jump needs to see it change.
        const scrollLog = deviceScrollLog();
        if (scrollLog.on() && nativeEvent.height !== inputHeight) scrollLog.say(`composer height ${inputHeight} → ${nativeEvent.height}`);
        setInputHeight(nativeEvent.height);
      }}
      onTextChange={({ nativeEvent }) => {
        setEventCount(nativeEvent.eventCount);
        composer.edit(paneId, nativeEvent.text);
      }}
      onKeyboardUser={onKeyboardUser ? ({ nativeEvent }) => {
        // A picker or the preview takes the keyboard away itself: that is not the user's wish.
        if (!picking && !preview) onKeyboardUser(nativeEvent.focused);
      } : undefined}
      onSubmit={() => {
        // ↩ is ✓ while it listens: the last words can still change, and the user must see them before they go.
        if (recording) void voiceTyping.finish();
        else if (ready) void composer.send(paneId, conversation);
      }}
      onImagePaste={({ nativeEvent: { id } }) => {
        composer.add(paneId, 'Pasted image', async () => {
          const pasted = await nativePaste.preparePaste(id);
          try { return await stageFile(pasted.uri, pasted.name, true); }
          finally { const file = new File(pasted.uri); if (file.exists) file.parentDirectory.delete(); }
        }, () => { void nativePaste.releasePaste(id).catch(() => {}); });
      }}
    />
  );
  const lines = (
    <>
      {draft.message || notice ? <Text accessibilityRole="alert" style={[styles.message, { color: palette.destructive }]}>{draft.message ?? notice}</Text> : null}
      {status && statusTap ? (
        <Pressable accessibilityRole="button" testID="composer-to-terminal" onPress={statusTap} style={styles.statusTap}>
          <Text style={[styles.message, { color: palette.controlAccent }]}>{status}</Text>
        </Pressable>
      ) : status ? <Text style={[styles.message, { color: palette.secondaryLabel }]}>{status}</Text> : null}
      {voiceLine && voice?.kind === 'problem' && voice.problem === 'no-permission' ? (
        <Pressable accessibilityRole="button" onPress={() => { voiceTyping.dismiss(); void Linking.openSettings(); }} style={styles.statusTap}>
          <Text style={[styles.message, { color: palette.controlAccent }]}>{voiceLine}</Text>
        </Pressable>
      ) : voiceLine ? <Text style={[styles.message, { color: palette.secondaryLabel }]}>{voiceLine}</Text> : null}
      {voice?.kind === 'heard' ? (
        <HeardAs language={voice.language} rewriting={voice.rewriting} palette={palette} onPick={(language) => { void voiceTyping.rewrite(language); }} />
      ) : null}
    </>
  );
  const heldActions = held ? (
    <View style={styles.actions}>
      <Action label="Discard" palette={palette} onPress={() => onHeld('discard')} />
      {held.compose ? <Action label={held.compose} palette={palette} onPress={() => onHeld('compose')} /> : null}
      <View style={{ flex: 1 }} />
      <Action label="Send" palette={palette} disabled={!connected || sendOff !== null} onPress={() => onHeld('send')} />
    </View>
  ) : heldSay ? (
    <View style={styles.actions}>
      <Action label="Discard" palette={palette} onPress={() => composer.heldSay(paneId, heldSay.id, 'discard')} />
      <Action label="Edit" palette={palette} disabled={locked} onPress={() => composer.heldSay(paneId, heldSay.id, 'edit')} />
      <View style={{ flex: 1 }} />
      <Action label="Send" palette={palette} disabled={!connected || sendOff !== null} onPress={() => composer.heldSay(paneId, heldSay.id, 'send')} />
    </View>
  ) : null;
  const add = {
    paste: () => { void inputRef.current?.paste(); },
    photos: () => { void pick('photos'); },
    files: () => { void pick('files'); },
  };
  const previewModal = (
    <Modal visible={!!preview} transparent animationType="fade" onRequestClose={() => setPreview(undefined)}>
      <View style={styles.preview}>
        <Image source={{ uri: preview }} style={{ flex: 1 }} contentFit="contain" />
        <Pressable accessibilityRole="button" onPress={() => setPreview(undefined)} style={styles.closePreview}>
          <Text style={{ color: '#fff', fontSize: 18 }}>Close preview</Text>
        </Pressable>
      </View>
    </Modal>
  );

  // A message bar as iOS draws one: ＋ for Attachments, and a field that grows
  // with its text and holds the Attachments and the round button: Send when
  // there is something to send, Cancel for an upload, and while the field
  // holds nothing, Stop when the Agent's turn can be stopped.
  const hasContent = draft.text.trim().length > 0 || draft.attachments.length > 0;
  const offersStop = !recording && !uploading && !(hasContent && !held) && !!stop?.button;
  const micOff = locked || (!!chooseSession && !draft.text);
  return (
    <View style={styles.dock}>
      {lines}
      {heldActions}
      <View style={styles.bar}>
        {recording ? (
          <Card style={[styles.cancelVoice, glass ? null : tile]} {...glassProps}>
            <Pressable accessibilityRole="button" accessibilityLabel="Cancel recording" onPress={voiceTyping.cancel} hitSlop={4} style={styles.cancelVoiceTap}>
              <SymbolView name="xmark" size={17} weight="semibold" tintColor={palette.controlAccent} />
            </Pressable>
          </Card>
        ) : <Host matchContents colorScheme={appearance} seedColor={palette.controlAccent}>
          <Menu
            label={
              <SwiftImage systemName="plus" size={19} color={palette.controlAccent}
                modifiers={[frame({ width: ONE_LINE_FIELD, height: ONE_LINE_FIELD }), contentShape(shapes.circle()),
                  glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' })]} />
            }
            modifiers={[buttonStyle('plain'), accessibilityLabel('Add'), offWhen(locked || picking)]}>
            <Button label="Photos" systemImage="photo.on.rectangle" onPress={add.photos} />
            <Button label="Files" systemImage="folder" onPress={add.files} />
            <Button label="Paste" systemImage="doc.on.clipboard" onPress={add.paste} />
          </Menu>
        </Host>}
        {/* The edge keeps the field visible where the glass and the screen come out the same colour. */}
        <Card style={[styles.field, styles.plain, glass ? { borderColor: palette.separator } : tile]} {...glassProps}>
          {attachments}
          {/* The input spans the field, so its scroll indicator is at the field's edge; the round button sits over its corner. */}
          <View>
            {input}
            <View style={styles.corner} pointerEvents="box-none">
              {offersStop && stop.button === 'needs-link' && !draft.text ? (
                <Text numberOfLines={1} style={{ color: palette.destructive }}>Needs the link</Text>
              ) : null}
              {voice?.kind === 'listening' ? <VoiceBars palette={palette} /> : recording ? (
                <View style={styles.microphone}><ActivityIndicator color={palette.secondaryLabel} /></View>
              ) : (
                <Pressable accessibilityRole="button" accessibilityLabel="Voice typing" accessibilityState={{ disabled: micOff }} disabled={micOff} hitSlop={{ top: 6, bottom: 6, left: 6 }}
                  onPress={() => { void voiceTyping.tap(composer, paneId); }} style={[styles.microphone, micOff && { opacity: 0.35 }]}>
                  <SymbolView name="mic.fill" size={18} tintColor={palette.secondaryLabel} />
                </Pressable>
              )}
              {recording ? (
                <Round label="Done" symbol="checkmark" color={palette.controlAccent} disabled={voice?.kind === 'finishing'}
                  onPress={() => { void voiceTyping.finish(); }} />
              ) : uploading ? (
                <Round label="Cancel" symbol="xmark" color={palette.secondaryLabel} onPress={() => composer.cancel(paneId)} />
              ) : offersStop ? (
                <Round label={stop.button === 'stopping' ? 'Stopping…' : 'Stop'} symbol="stop.fill" color={palette.destructive}
                  disabled={stop.button !== 'stop'} onPress={stop.onStop} />
              ) : (
                // Off when there is nothing to send, and never gone: the microphone beside it stays in its place.
                <Round label="Send" symbol="arrow.up" color={palette.controlAccent} disabled={!ready} onPress={() => { void composer.send(paneId, conversation); }} />
              )}
            </View>
          </View>
        </Card>
      </View>
      {previewModal}
    </View>
  );
}

/** The bar's round button: a white symbol on a filled circle, dimmed while off. */
function Round({ label, symbol, color, onPress, disabled = false }: {
  label: string; symbol: SFSymbol; color: ColorValue; onPress(): void; disabled?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
    onPress={onPress} disabled={disabled} hitSlop={6} style={[styles.round, { backgroundColor: color }, disabled && { opacity: 0.35 }]}>
    <SymbolView name={symbol} size={15} weight="bold" tintColor="#fff" />
  </Pressable>;
}

function Action({ label, palette, onPress, disabled = false }: {
  label: string; palette: Appearance; onPress(): void; disabled?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
    onPress={onPress} disabled={disabled} style={[styles.action, disabled && { opacity: 0.35 }]}>
    <Text style={{ color: palette.controlAccent, fontWeight: '600' }}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  plain: { borderWidth: StyleSheet.hairlineWidth },
  input: { minHeight: ONE_LINE },
  dock: { paddingHorizontal: 10, paddingTop: 4, paddingBottom: 6 },
  bar: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  field: { flex: 1, borderRadius: 20, overflow: 'hidden', paddingHorizontal: 4 },
  corner: { position: 'absolute', right: 0, bottom: 0, flexDirection: 'row', alignItems: 'center' },
  microphone: { width: MICROPHONE, height: ONE_LINE, alignItems: 'center', justifyContent: 'center' },
  cancelVoice: { width: ONE_LINE_FIELD, height: ONE_LINE_FIELD, borderRadius: ONE_LINE_FIELD / 2, overflow: 'hidden' },
  cancelVoiceTap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  round: { width: ROUND, height: ROUND, borderRadius: ROUND / 2, margin: ROUND_MARGIN, alignItems: 'center', justifyContent: 'center' },
  attachments: { marginTop: 6, marginHorizontal: 4, maxHeight: 88 },
  attachment: { width: 84, height: 80, marginRight: 8, borderRadius: 12, overflow: 'hidden' },
  thumbnail: { width: 84, height: 80, justifyContent: 'center' },
  remove: { position: 'absolute', right: 0, top: 0, width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  retry: { position: 'absolute', bottom: 0, left: 0, right: 0, alignItems: 'center', padding: 8 },
  actions: { flexDirection: 'row', alignItems: 'center' },
  action: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 9 },
  message: { fontSize: 12, paddingHorizontal: 8, paddingVertical: 4 },
  statusTap: { minHeight: 44, justifyContent: 'center' },
  preview: { flex: 1, backgroundColor: '#000e', paddingTop: 60, paddingBottom: 40 },
  closePreview: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
