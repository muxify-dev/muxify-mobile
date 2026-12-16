import { useEffect, useRef } from 'react';

import { Section } from '@expo/ui/swift-ui';
import { accessibilityLabel } from '@expo/ui/swift-ui/modifiers';

import { GoToRows, useGoToNotices } from '@/components/go-to-rows';
import { SectionHeader } from '@/components/section-header';
import type { Appearance } from '@/constants/app-theme';
import type { GoToMode } from '@/domain/go-to';
import { noticesOf, type ScreenNotice } from '@/domain/screen-notice';
import { useGoTo, type GoTo, type GoToField } from '@/hooks/use-go-to';
import { useHostListing } from '@/hooks/use-host-listing';
import { useHostRecords } from '@/hooks/use-host-records';
import type { Host, PlaceTab } from '@/storage/records';
import { useAttachState, useCurrentAttach } from '@/tmux/attach-context';

/** What Home's one Go to field says to every Host's group: whether it is open, in which mode, and its text. */
export interface HomeGoToField {
  /** Null while the field does not have the keys. */
  mode: GoToMode | null;
  query: string;
}

/**
 * One Host's group in Home's Go to: the Host's name, then the rows that the
 * Host ranks for the text in Home's field (ADR 0032). Home draws one for each
 * open Host, in the Settings order. Each runs its own Go to, so a Host that is
 * slow or cannot be reached keeps only its own group waiting.
 *
 * Home's field is the one field of every group: the group opens, follows the
 * text, and closes with it. Home moves the List Keys across the groups, so
 * only the group that has them (`active`) shows its highlight. The group gives
 * Home its Go to (`onGoTo`), and its Screen Notices (`onNotices`).
 */
export function HomeGoToGroup({ host, field, endField, active, palette, onGoTo, onNotices, onEntered }: {
  host: Host;
  field: HomeGoToField;
  /** Ends the search of Home's field, as a pick does before Home goes on. */
  endField: GoToField;
  active: boolean;
  palette: Appearance;
  onGoTo: (hostId: string, go: GoTo | null) => void;
  onNotices: (hostId: string, notices: readonly ScreenNotice[]) => void;
  onEntered: (tab: PlaceTab | null) => void;
}) {
  const hostId = host.id;
  const hostListing = useHostListing(hostId);
  const { recent } = useHostRecords(hostId);
  const attach = useCurrentAttach();
  const attachState = useAttachState(attach);
  const attachedSession = attach && attach.hostId === hostId && attachState ? attachState.sessionName : undefined;
  const go = useGoTo({ hostId, host, recent, hostListing, attachedSession, field: endField, onEntered });

  // The field's open, mode and text reach the group's Go to after each render that changes them.
  const latest = useRef(go);
  const followed = useRef('');
  useEffect(() => {
    latest.current = go;
    onGoTo(hostId, go);
  });
  useEffect(() => () => onGoTo(hostId, null), [hostId, onGoTo]);
  useEffect(() => {
    const groupGo = latest.current;
    if (field.mode === null) {
      followed.current = '';
      groupGo.reset();
      return;
    }
    groupGo.open(field.mode);
    if (field.query === followed.current) return;
    followed.current = field.query;
    groupGo.change(field.query);
  }, [field.mode, field.query]);

  const goNotices = useGoToNotices(go, { hostProblemShown: false });
  const notices = noticesOf(goNotices.write, goNotices.read, ...goNotices.entry);
  // Each render builds new notices, so Home hears of them only when what they say changes: else Home's render renders them again.
  const said = JSON.stringify(notices);
  const latestNotices = useRef(notices);
  useEffect(() => {
    latestNotices.current = notices;
  });
  useEffect(() => {
    onNotices(hostId, latestNotices.current);
  }, [hostId, onNotices, said]);
  useEffect(() => () => onNotices(hostId, []), [hostId, onNotices]);

  // A Host with no Host Server has no Go to.
  if (go.sessionsOnly) return null;
  return (
    <>
      <Section
        header={<SectionHeader palette={palette}>{host.displayName}</SectionHeader>}
        modifiers={[accessibilityLabel(`Go to on ${host.displayName}`)]}>
        {null}
      </Section>
      <GoToRows go={go} palette={palette} highlightShown={active} />
    </>
  );
}
