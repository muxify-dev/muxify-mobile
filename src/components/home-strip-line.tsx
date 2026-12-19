import { useMemo } from 'react';

import { Button, Capsule, HStack, Menu, ProgressView, Text, VStack } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  buttonStyle,
  controlSize,
  font,
  foregroundColor,
  frame,
  id,
  padding,
} from '@expo/ui/swift-ui/modifiers';

import type { HostFeedState } from '@/components/home-host-feed';
import type { Appearance } from '@/constants/app-theme';
import { hostStrip, type HostStrip } from '@/domain/host-strip';

/** The strip line over Home's list: the Hosts that are not live, from their feeds, with a stable identity while the words stay. */
export function useStripLine(feeds: readonly HostFeedState[]): HostStrip | null {
  const strip = hostStrip(feeds.map((feed) => ({ hostId: feed.host.id, name: feed.host.displayName, state: feed.state })));
  const key = JSON.stringify(strip === null ? null : [strip.kind, strip.text, strip.kind === 'one' ? [strip.host.hostId, strip.host.state] : strip.hosts.map((host) => [host.hostId, host.state.text])]);
  // The key says when the line changed; the object is the one of the render that made the key.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => strip, [key]);
}

/** The height of the strip line: one line of 13 pt text, a line that moves no row under it. */
const STRIP_HEIGHT = 24;

/**
 * The one line at the top of the list: the Host state, never the order changes
 * that wait (those are the pill over the list, ADR 0083). A Host that is not
 * live names itself and its state, with Try again; two or more share one line
 * with Details, which lists each with its Try again. While a card moves, it
 * says which (Cancel is in the bar).
 */
export function StripLine({ rowId, strip, moving, palette, feeds, colours }: {
  rowId: string;
  strip: HostStrip | null;
  moving: string | null;
  palette: Appearance;
  feeds: Readonly<Record<string, HostFeedState>>;
  colours: ReadonlyMap<string, string> | null;
}) {
  const words = [font({ size: 13 }), foregroundColor(palette.secondaryLabel)];
  const accent = [buttonStyle('plain'), font({ size: 13, weight: 'semibold' }), foregroundColor(palette.controlAccent)];
  return (
    <VStack alignment="leading" spacing={0} modifiers={[id(rowId), padding({ horizontal: 32, top: 6, bottom: 6 }), frame({ maxWidth: 3000, alignment: 'leading' })]}>
      <HStack spacing={4} modifiers={[frame({ maxWidth: 3000, height: STRIP_HEIGHT, alignment: 'leading' })]}>
        {moving !== null ? (
          <Text modifiers={words}>{`Moving ${moving}`}</Text>
        ) : strip === null ? null : strip.kind === 'one' ? (
          <>
            {colours?.get(strip.host.hostId) === undefined ? null : (
              <Capsule modifiers={[frame({ width: 4, height: 14 }), foregroundColor(colours.get(strip.host.hostId)!)]} />
            )}
            {strip.host.state.busy ? <ProgressView modifiers={[controlSize('mini'), frame({ width: 16, height: 16 })]} /> : null}
            <Text modifiers={words}>{strip.text}</Text>
            {strip.host.state.tryAgain ? (
              <>
                <Text modifiers={words}>·</Text>
                <Button label="Try again" onPress={() => feeds[strip.host.hostId]?.retry()} modifiers={[...accent, accessibilityLabel(`Try ${strip.host.name} again`)]} />
              </>
            ) : null}
          </>
        ) : (
          <>
            <Text modifiers={words}>{strip.text}</Text>
            <Text modifiers={words}>·</Text>
            <Menu label="Details" modifiers={[...accent, accessibilityLabel('Host details')]}>
              {strip.hosts.map((host) => (
                <Button
                  key={host.hostId}
                  label={host.state.tryAgain ? `${host.name} · ${host.state.text} · Try again` : `${host.name} · ${host.state.text}`}
                  systemImage={host.state.tryAgain ? 'arrow.clockwise' : undefined}
                  onPress={() => feeds[host.hostId]?.retry()}
                />
              ))}
            </Menu>
          </>
        )}
      </HStack>
    </VStack>
  );
}
