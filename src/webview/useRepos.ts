import { useCallback, useEffect, useState } from 'react';
import type { RepoSummary } from '../shared/protocol';
import { call, onHostMessage } from './rpc';

/** The registered repos; undefined while loading. */
export function useRepos(): RepoSummary[] | undefined {
  const [repos, setRepos] = useState<RepoSummary[]>();
  const load = useCallback(() => call('listRepos').then(setRepos, () => undefined), []);
  useEffect(() => {
    void load();
    return onHostMessage((m) => {
      if (m.kind === 'event') void load();
    });
  }, [load]);
  return repos;
}
