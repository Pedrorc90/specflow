import type { EditorAction } from '../shared/protocol.js';

/**
 * What Telar needs from an editor. Each connected client implements it its own way; paths are absolute
 * and already validated by the host.
 */
export interface EditorPort {
  openFile(path: string, line?: number): Promise<void>;
  openArtifact(path: string): Promise<void>;
  openContext(path: string): Promise<void>;
  copyToClipboard(text: string): Promise<void>;
  notify(level: 'info' | 'error', text: string): void;
}

/** Opens things in someone else's editor and tells this client where they went. */
export function forwardingEditorPort(own: EditorPort, other: EditorPort): EditorPort {
  const told = async (opened: Promise<void>) => {
    await opened;
    own.notify('info', 'Abierto en VS Code.');
  };
  return {
    ...own,
    openFile: (path, line) => told(other.openFile(path, line)),
    openArtifact: (path) => told(other.openArtifact(path)),
    openContext: (path) => told(other.openContext(path)),
  };
}

/** EditorPort that ships every action to a remote client. */
export function remoteEditorPort(send: (action: EditorAction) => void): EditorPort {
  return {
    openFile: async (path, line) => send({ action: 'openFile', path, line }),
    openArtifact: async (path) => send({ action: 'openArtifact', path }),
    openContext: async (path) => send({ action: 'openContext', path }),
    copyToClipboard: async (text) => send({ action: 'copyToClipboard', text }),
    notify: (level, text) => send({ action: 'notify', level, text }),
  };
}
