import { useCallback, useState } from 'react';

/** What the header says while a tmux verb that runs from a tap waits for tmux, such as "Splitting the Pane". */
export interface ShownVerbs {
  /** The newest running verb's words, or undefined when none runs. */
  doing: string | undefined;
  /** Runs `verb`, and says `doing` from the call until the verb ends, also when it fails. */
  showVerb: (doing: string, verb: () => Promise<void>) => Promise<void>;
}

export function useShownVerbs(): ShownVerbs {
  const [verbs, setVerbs] = useState<readonly { id: symbol; doing: string }[]>([]);
  const showVerb = useCallback(async (doing: string, verb: () => Promise<void>) => {
    const id = Symbol(doing);
    setVerbs((running) => [...running, { id, doing }]);
    try {
      await verb();
    } finally {
      setVerbs((running) => running.filter((each) => each.id !== id));
    }
  }, []);
  return { doing: verbs.at(-1)?.doing, showVerb };
}
