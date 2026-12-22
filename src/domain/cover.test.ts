import type { ConnectStep } from '@/tmux/attach';
import type { DisconnectKind } from '@/tmux/disconnect-reason';

import type { ScreenNotice } from './screen-notice';
import { actionsFor, coverNotice, coverOf, type Cover, type CoverAction, type CoverFacts, type Stop } from './cover';
import type { Lookup } from './reconnect';
import type { Typing } from './typing';

const PLACE = { hostName: 'dev-box', session: 'api' };
const reason = (kind: DisconnectKind, detail = 'why') => ({ kind, detail });

/** What a Cover is, in one word a table can hold. */
function shape(cover: Cover): string {
  switch (cover.kind) {
    case 'none':
      return 'none';
    case 'connection-screen': {
      const at = cover.steps?.find((mark) => mark.state === 'at' || mark.state === 'failed');
      return `screen ${cover.title}` +
        (at ? ` @${at.step}${at.state === 'failed' ? ' failed' : ''}` : '') +
        (cover.failure ? `: ${cover.failure.title} [${cover.actions.join(', ')}]` : ` [${cover.actions.join(', ')}]`);
    }
    case 'content':
      switch (cover.says.kind) {
        case 'wait':
          return `content, Wait ${cover.says.label}`;
        case 'failure':
          return `content, Blocker ${cover.says.failure.title} [${cover.says.failure.actions.join(', ')}]`;
        case 'none':
          return 'content, says nothing';
        case 'link':
          return 'content, the Link Watch says';
      }
  }
}

const attach = (typing: Typing, paintedOnce: boolean, step: ConnectStep = 'attaching') => ({ typing, step, paintedOnce });
const facts = (over: Partial<CoverFacts>): CoverFacts => ({ missing: null, lookup: null, attach: null, place: PLACE, ...over });

describe('coverOf', () => {
  it.each<[string, Partial<CoverFacts>, string]>([
    // S12: nothing to attach to.
    ['a Host that is not saved', { missing: 'This Host is no longer saved.' }, 'screen Terminal: This Host is no longer saved. [go-home]'],
    // S1: a first connect.
    ['before there is an Attach', {}, 'screen Connecting @connecting [go-home]'],
    ['connecting', { attach: attach({ kind: 'waiting', for: 'connecting' }, false, 'connecting') }, 'screen Connecting @connecting [go-home]'],
    ['signing in', { attach: attach({ kind: 'waiting', for: 'connecting' }, false, 'signing-in') }, 'screen Connecting @signing-in [go-home]'],
    ['connected, nothing painted yet', { attach: attach({ kind: 'open' }, false) }, 'screen Connecting @attaching [go-home]'],
    ['connected and painted', { attach: attach({ kind: 'open' }, true) }, 'none'],
    // S2: the link drops before the first paint.
    ['reconnecting before the first paint', { attach: attach({ kind: 'waiting', for: 'reconnecting' }, false, 'connecting') }, 'screen Connecting @connecting [go-home]'],
    ['a retry that failed before the first paint', { attach: attach({ kind: 'stopped', reason: reason('transport-lost') }, false, 'connecting') }, 'screen Connecting @connecting failed: Connection lost [reconnect, go-home]'],
    // S3, S4, S10: the link drops while working.
    ['reconnecting over content', { attach: attach({ kind: 'waiting', for: 'reconnecting' }, true, 'connecting') }, 'content, the Link Watch says'],
    ['restoring over content', { attach: attach({ kind: 'waiting', for: 'restoring' }, true, 'connecting') }, 'content, the Link Watch says'],
    ['an unreachable Host over content', { attach: attach({ kind: 'stopped', reason: reason('host-unreachable') }, true) }, 'content, Blocker Could not reach dev-box [try-again, edit-host, go-home]'],
    // S5: a first connect that fails.
    ['the Identity refused before any paint', { attach: attach({ kind: 'stopped', reason: reason('authentication') }, false, 'signing-in') }, 'screen Connecting @signing-in failed: dev-box did not accept the Identity [edit-host, go-home]'],
    // S7: the Session ends.
    ['a Session that ended', { attach: attach({ kind: 'stopped', reason: reason('session-ended') }, true) }, 'content, Blocker api has ended [choose-session, go-home]'],
    // S8: a Session switch: the Title Sheet says it, not a Banner.
    ['a Session switch', { attach: attach({ kind: 'waiting', for: 'switching' }, true) }, 'content, says nothing'],
    // S11: a changed key waits for the user.
    ['a changed key over content', { attach: attach({ kind: 'waiting', for: 'host-key' }, true) }, 'content, Blocker dev-box presented a different host key [accept-key, go-home]'],
    ['a changed key before any paint', { attach: attach({ kind: 'waiting', for: 'host-key' }, false) }, 'screen Connecting @attaching failed: dev-box presented a different host key [accept-key, go-home]'],
    // S12: Disconnect.
    ['closed on purpose', { attach: attach({ kind: 'stopped', reason: null }, true) }, 'none'],
    ['cancelled by the user', { attach: attach({ kind: 'stopped', reason: reason('user-closed') }, false) }, 'none'],
    ['tmux missing', { attach: attach({ kind: 'stopped', reason: reason('tmux-unavailable') }, true) }, 'content, Blocker tmux is not on dev-box [edit-host, go-home]'],
    ['an ending nobody named', { attach: attach({ kind: 'stopped', reason: reason('unknown') }, true) }, 'content, Blocker Disconnected [try-again, go-home]'],
  ])('is right for %s', (_, over, expected) => {
    expect(shape(coverOf(facts(over)))).toBe(expected);
  });

  // S6: a cold start reopens the Last Place.
  it.each<[string, Lookup, CoverFacts['attach'], string]>([
    ['looking for the Session', { kind: 'at', step: 'looking-for-session' }, null, 'screen Trying to reconnect @looking-for-session [go-home]'],
    ['found, attaching', { kind: 'found' }, attach({ kind: 'waiting', for: 'connecting' }, false, 'signing-in'), 'screen Trying to reconnect @attaching [go-home]'],
    ['found, painted', { kind: 'found' }, attach({ kind: 'open' }, true), 'none'],
    ['the Session gone', { kind: 'failed', step: 'looking-for-session', reason: null }, null, 'screen Trying to reconnect @looking-for-session failed: api is no longer on dev-box [choose-session, go-home]'],
    ['the key changed', { kind: 'failed', step: 'checking-host-key', fingerprint: 'SHA256:x' }, null, 'screen Trying to reconnect @checking-host-key failed: dev-box presented a different host key [accept-key, go-home]'],
    ['the Host unreachable', { kind: 'failed', step: 'connecting', reason: 'timed out' }, null, 'screen Trying to reconnect @connecting failed: Could not reach dev-box [try-again, edit-host, go-home]'],
    ['the Attach failing after the visit', { kind: 'found' }, attach({ kind: 'stopped', reason: reason('session-ended') }, false), 'screen Trying to reconnect @attaching failed: api has ended [choose-session, go-home]'],
    ['a later drop, once painted', { kind: 'found' }, attach({ kind: 'waiting', for: 'reconnecting' }, true, 'connecting'), 'content, the Link Watch says'],
  ])('is right on a cold start, %s', (_, lookup, current, expected) => {
    expect(shape(coverOf(facts({ lookup, attach: current })))).toBe(expected);
  });
});

describe('actionsFor', () => {
  it.each<[Stop, CoverAction[]]>([
    ['transport-lost', ['reconnect', 'go-home']],
    ['host-unreachable', ['try-again', 'edit-host', 'go-home']],
    ['unknown', ['try-again', 'go-home']],
    ['authentication', ['edit-host', 'go-home']],
    ['tmux-unavailable', ['edit-host', 'go-home']],
    ['host-key', ['go-home']],
    ['key-changed', ['accept-key', 'go-home']],
    ['session-ended', ['choose-session', 'go-home']],
    ['user-closed', ['go-home']],
    ['host-missing', ['go-home']],
  ])('offers the right buttons for %s', (stop, actions) => {
    expect(actionsFor(stop)).toEqual(actions);
  });
});

describe('coverNotice, the Cover over painted content as a candidate notice', () => {
  const noop = () => {};
  const painted = (typing: Typing): Cover => coverOf(facts({ attach: attach(typing, true) }));
  const notice = (cover: Cover) => coverNotice({ key: 'cover', cover, onAction: noop });

  it('is a Wait while painted content waits for a Connection', () => {
    expect(notice(painted({ kind: 'waiting', for: 'connecting' }))).toEqual({ kind: 'wait', key: 'cover', title: 'Connecting' });
  });

  it('leaves the notice of a lost link to the Link Watch (R9)', () => {
    expect(notice(painted({ kind: 'waiting', for: 'reconnecting' }))).toBeNull();
    expect(notice(painted({ kind: 'waiting', for: 'restoring' }))).toBeNull();
  });

  it('is a Blocker with the actions of its Stop when painted content stopped, and asks for the first', () => {
    const blocked: ScreenNotice | null = notice(painted({ kind: 'stopped', reason: reason('host-unreachable', 'Timed out') }));
    expect(blocked).toMatchObject({ kind: 'blocker', title: 'Could not reach dev-box', reason: 'Timed out' });
    if (blocked?.kind !== 'blocker') throw new Error('expected a Blocker');
    expect(blocked.actions.map((a) => [a.label, a.prominent])).toEqual([['Try again', undefined], ['Edit Host', false], ['Go Home', false]]);
  });

  it('says nothing for a Session switch or the Connection Screen', () => {
    expect(notice(painted({ kind: 'waiting', for: 'switching' }))).toBeNull();
    expect(notice(coverOf(facts({ missing: 'no Host' })))).toBeNull();
  });
});
