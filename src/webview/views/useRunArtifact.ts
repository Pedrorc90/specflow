import { useEffect, useState } from 'react';
import { call, onHostMessage } from '../rpc';
import type { RunRef } from '../router';

/** JSON of another artifact of the same run (e.g. capture from the requirements view); null if not produced yet. */
export function useRunArtifact<T>({ repoId, runId }: RunRef, artifact: string): T | null | undefined {
  const [json, setJson] = useState<T | null>();
  useEffect(() => {
    let alive = true;
    const load = () =>
      call('getArtifact', { repoId, runId, artifact }).then(
        (a) => alive && setJson(a ? (a.json as T) : null),
        () => alive && setJson(null),
      );
    void load();
    const off = onHostMessage((m) => {
      if (m.kind === 'event') void load();
    });
    return () => {
      alive = false;
      off();
    };
  }, [repoId, runId, artifact]);
  return json;
}
