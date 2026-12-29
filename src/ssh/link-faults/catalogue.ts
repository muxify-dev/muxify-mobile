export const features = ['Whole connection', 'Home', 'Go to', 'Terminal View', 'Chat View', 'Attachments', 'Web View'] as const;
type Feature = typeof features[number];
type Where = 'everything' | 'dial' | 'snapshot' | 'environment' | 'search' | 'control' | 'output' | 'conversation' | 'say' | 'upload' | 'tunnel';
type What = 'wait' | 'hold' | 'drop' | 'end' | 'fail';
type Setting = 'host' | 'endsAfterMs' | 'times' | 'waitMs' | 'downMs';

function fault(feature: Feature, name: string, expect: string, where: Where, what: What, ...options: Setting[]) {
  const settings: Setting[] = ['host', 'endsAfterMs', ...options];
  return { feature, name, expect, where, what, settings };
}

const list = {
  'connection.slow': fault('Whole connection', 'The network is slow', 'The screen stays usable while answers take longer.', 'everything', 'wait', 'waitMs'),
  'connection.no-answer': fault('Whole connection', 'The Host does not answer', 'The app reports a timeout and tries again.', 'dial', 'fail'),
  'connection.drops': fault('Whole connection', 'The connection drops', 'The app reconnects when the link comes back.', 'everything', 'end', 'downMs'),
  'connection.flaps': fault('Whole connection', 'The connection drops again and again', 'The link alternates between down and up every five seconds.', 'everything', 'end'),
  'connection.silent': fault('Whole connection', 'The connection goes silent', 'The app detects the silent link.', 'everything', 'hold'),
  'connection.sign-in-refused': fault('Whole connection', 'The Host refuses your sign-in', 'The app asks you to check your sign-in.', 'dial', 'fail'),
  'connection.key-changed': fault('Whole connection', 'The key of the Host has changed', 'Review the real fingerprint before you accept it.', 'dial', 'fail'),
  'home.slow': fault('Home', 'The list loads slowly', 'The last list stays visible.', 'snapshot', 'wait', 'waitMs'),
  'home.stops': fault('Home', 'The list stops updating', 'The list catches up when the test ends.', 'snapshot', 'hold'),
  'home.answer-lost': fault('Home', 'Your change gets no answer', 'A retry must not make a second change.', 'environment', 'drop', 'times'),
  'go-to.slow': fault('Go to', 'The results come slowly', 'You can keep typing while you wait.', 'search', 'wait', 'waitMs'),
  'go-to.no-answer': fault('Go to', 'The results do not come', 'The list offers Try again.', 'search', 'drop', 'times'),
  'terminal.slow': fault('Terminal View', 'The Session opens slowly', 'You can go back while the Session opens.', 'control', 'wait', 'waitMs'),
  'terminal.stops': fault('Terminal View', 'The output stops', 'Output resumes in order when the test ends.', 'output', 'hold'),
  'chat.slow': fault('Chat View', 'The conversation opens slowly', 'You can leave the chat while it loads.', 'conversation', 'wait', 'waitMs'),
  'chat.stops': fault('Chat View', 'New messages stop', 'Messages arrive in order when the test ends.', 'conversation', 'hold'),
  'chat.answer-lost': fault('Chat View', 'Your message is sent, but no answer comes back', 'The chat must not send it two times.', 'say', 'drop', 'times'),
  'upload.slow': fault('Attachments', 'The upload is slow', 'The upload shows progress.', 'upload', 'wait', 'waitMs'),
  'upload.stops': fault('Attachments', 'The upload stops in the middle', 'The attachment stays available to try again.', 'upload', 'drop'),
  'web.cannot-connect': fault('Web View', 'The page cannot connect to the Host', 'The page reports that it cannot open.', 'tunnel', 'end'),
  'web.lost': fault('Web View', 'The page loses the Host', 'The open page stays visible.', 'tunnel', 'end'),
};

export type LinkFaultId = keyof typeof list;
export type LinkFault = ReturnType<typeof fault> & { id: LinkFaultId };
export const catalogue: readonly LinkFault[] = (Object.keys(list) as LinkFaultId[]).map(id => ({ id, ...list[id] }));
export function isLinkFault(id: unknown): id is LinkFaultId {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(list, id);
}

export interface TestSettings {
  host: string;
  times: 'next' | 'every';
  endsAfterMs: number;
  waitMs: number;
  downMs: number | 'until-end';
}

export function defaults(id: LinkFaultId): TestSettings {
  return { host: 'all', times: list[id].settings.includes('times') ? 'next' : 'every',
    endsAfterMs: 120000, waitMs: 3000, downMs: 10000 };
}
