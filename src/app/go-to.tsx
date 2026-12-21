import { useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useCallback, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { Form, Host, Section, TextField, type TextFieldRef, useNativeState } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  autocorrectionDisabled,
  background,
  environment,
  listRowBackground,
  onSubmit,
  scrollContentBackground,
  submitLabel,
  textInputAutocapitalization,
  tint,
} from '@expo/ui/swift-ui/modifiers';

import { placeTabRoute } from '@/browser/place-tab-route';
import { noticesOf } from '@/domain/screen-notice';
import { GoToRows, useCopyPath, useGoToNotices } from '@/components/go-to-rows';
import { actionOf } from '@/domain/pending-action';
import { SHEET } from '@/hooks/use-host-write';
import { NoticeLayer } from '@/components/notice-layer';
import { SheetWrite } from '@/components/sheet-write';
import { useGoTo } from '@/hooks/use-go-to';
import { useHostListing } from '@/hooks/use-host-listing';
import { useHostRecords } from '@/hooks/use-host-records';
import { useScreenKeyboardShortcuts } from '@/keyboard/key-commands';
import { useSettings } from '@/settings/settings-context';
import type { PlaceTab } from '@/storage/records';
import { useAttachState, useCurrentAttach } from '@/tmux/attach-context';

/**
 * Go to from the Terminal Screen or the Web View (ADR 0059): a sheet over that
 * screen, with its own field that has the keys at once, and the same rows and
 * picks as the Host Screen's Go to. Cancel and Escape go back to the screen
 * under it, as it was, and the Live Page waits. A pick ends on the Terminal
 * Screen, or on the page of the Place's Tab, with no Host Screen on the way.
 */
export default function GoToScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const { hostId } = useLocalSearchParams<{ hostId: string }>();
  const { appearance, palette } = useSettings();

  const { host, recent } = useHostRecords(hostId);
  const hostListing = useHostListing(hostId);
  const attach = useCurrentAttach();
  const attachState = useAttachState(attach);
  const attachedSession = attach && attach.hostId === hostId && attachState ? attachState.sessionName : undefined;

  const text = useNativeState('');
  const input = useRef<TextFieldRef>(null);
  const field = useMemo(() => ({
    clear: () => void input.current?.clear(),
    // The sheet's field has no search of its own to end.
    end: () => {},
  }), []);

  // The sheet is over a Terminal Screen or a Web View. A Session without a Tab
  // goes on the Terminal Screen under it, or takes the place of the Web View. A
  // Place with a Tab takes the place of either, so Back from it goes to the
  // Host Screen and no second screen stacks.
  const entered = useCallback((tab: PlaceTab | null) => {
    const routes = navigation.getState()?.routes ?? [];
    if (tab === null && routes[routes.length - 2]?.name === 'terminal') {
      router.dismissTo('/terminal');
      return;
    }
    router.dismiss();
    router.replace(tab ? placeTabRoute(tab) : '/terminal');
  }, [navigation, router]);

  const go = useGoTo({ hostId, host, recent, hostListing, attachedSession, field, onEntered: entered });

  // Go to is open for as long as the sheet has the focus, and asks at once.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one open for each focus; `go.open` changes with every render.
  useFocusEffect(useCallback(() => go.open('all'), []));

  // Paste Path goes to the active Pane of the Terminal Screen under the sheet, so a Web View under it has none.
  // The Terminal Screen takes the path from its route and puts it in the Pane.
  const overTerminal = navigation.getState()?.routes.at(-2)?.name === 'terminal';
  const copyPath = useCopyPath('go-to-path');
  const paths = useMemo(() => ({
    copy: copyPath.copy,
    paste: overTerminal ? (path: string) => router.dismissTo({ pathname: '/terminal', params: { pastePath: path } }) : null,
  }), [copyPath.copy, overTerminal, router]);

  const goNotices = useGoToNotices(go, { hostProblemShown: false });
  const notices = noticesOf(goNotices.write, goNotices.read, ...goNotices.entry, ...copyPath.notices);

  const cancel = useCallback(() => router.back(), [router]);
  useScreenKeyboardShortcuts({ ...go.keys, 'list-close': cancel });

  return (
    <View style={styles.fill}>
      <SheetWrite
        action={actionOf<unknown>(go.pick.write, 'go-to', SHEET.placeholder)}
        title="Go to"
        cancel={{ label: 'Cancel', accessibilityLabel: 'Cancel Go to', onPress: cancel, staysOn: true }}
      >
        <NoticeLayer notices={notices}>
          <Host style={styles.fill} matchContents={false}>
            <Form
              modifiers={[
                environment('colorScheme', appearance),
                scrollContentBackground('hidden'),
                background(palette.background),
                tint(palette.controlAccent),
              ]}>
              <Section modifiers={[listRowBackground(palette.rowSurface)]}>
                <TextField
                  ref={input}
                  text={text}
                  autoFocus
                  placeholder="Go to"
                  onTextChange={go.change}
                  modifiers={[
                    accessibilityLabel('Go to field'),
                    textInputAutocapitalization('never'),
                    autocorrectionDisabled(),
                    submitLabel('go'),
                    onSubmit(go.submit),
                  ]}
                />
              </Section>
              <GoToRows go={go} palette={palette} paths={paths} />
            </Form>
          </Host>
        </NoticeLayer>
      </SheetWrite>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});
