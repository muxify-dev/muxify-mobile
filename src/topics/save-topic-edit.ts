import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';

import { refuse, then, unsure, value, type Ask } from './ask';
import type { TopicId } from './environment';
import { changeTopic } from './host-writes';
import { newRequestId } from './request';
import { applied, changes, type FieldErrors, type TopicChange, type TopicFields } from './topic-edit';

const say = speakingAs(deviceLog(), 'edit-topic');

/**
 * The Save of the Edit sheet as an `Ask`: each changed field is its own Change,
 * sent one at a time. A refusal leaves its field as the Host had it, puts the
 * Host's reason under it, and the Save goes on with the next field. An answer in
 * doubt stops the Save: the next Save sends that field again with the same Request
 * id (the Change's key). `ended` gets the fields the Host now has, at every end
 * that sends something, so a second Save sends only what still differs.
 */
export function saveTopicEdit(topic: TopicId, saved: TopicFields, wanted: TopicFields, ended: (now: TopicFields) => void): Ask<true> {
  // Each Save tap is its own Request, as it was before: a Try again is a new Save.
  const save = newRequestId();
  let now = saved;
  const errors: FieldErrors = {};
  const send = (rest: TopicChange[]): Ask<true> => {
    const [change, ...later] = rest;
    if (change === undefined) {
      ended(now);
      const refused = Object.keys(errors);
      say(refused.length === 0 ? 'saved a Topic edit' : `the Host refused a Topic edit of ${refused.join(', ')}`);
      return refused.length > 0 ? refuse('The Host refused part of the edit.', errors as Record<string, string>) : value(true as const);
    }
    return then(changeTopic(topic, change, save), (result) => {
      if (result.kind === 'in-doubt') {
        ended(now);
        return unsure(result.reason);
      }
      if (result.kind === 'refused') errors[change.field] = result.reason;
      else now = applied(now, change);
      return send(later);
    });
  };
  return send(changes(saved, wanted));
}
