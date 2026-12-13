import { createWriteStream, mkdirSync, type WriteStream } from 'node:fs';
import { join } from 'node:path';

export interface ServerLog {
  line(text: string): void;
  close(): void;
}

/** Appends to `<home>/logs/telar-<day>.log` (one file per day) and, optionally, to the console. */
export function createLog(home: string, toConsole: boolean): ServerLog {
  const dir = join(home, 'logs');
  mkdirSync(dir, { recursive: true });
  let day = '';
  let file: WriteStream | undefined;
  return {
    line(text) {
      const today = new Date().toISOString().slice(0, 10);
      if (today !== day) {
        file?.end();
        day = today;
        file = createWriteStream(join(dir, `telar-${day}.log`), { flags: 'a' });
        file.on('error', () => undefined); // a full disk must not stop the runs
      }
      file!.write(text + '\n');
      if (toConsole) console.log(text);
    },
    close: () => void file?.end(),
  };
}

export const stamp = (text: string) => `[${new Date().toISOString().slice(11, 19)}] ${text}`;
