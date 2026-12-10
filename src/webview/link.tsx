import type { ReactNode } from 'react';
import { navigate } from './router';

/** In-app link. A real <button> so VS Code's webview click interception never sees an anchor. */
export function Link({ to, children }: { to: string; children: ReactNode }) {
  return (
    <button type="button" className="link" onClick={() => navigate(to)}>
      {children}
    </button>
  );
}
