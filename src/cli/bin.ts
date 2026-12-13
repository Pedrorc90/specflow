import { join } from 'node:path';
import { openInBrowser } from '../client/open-browser.js';
import { telarHome } from '../host/config.js';
import { main } from './main.js';

// Bundled as dist/telar.cjs, next to the rest of the files Telar ships.
void main(process.argv.slice(2), {
  home: telarHome(),
  assets: join(__dirname, '..'),
  script: __filename,
  out: (text) => console.log(text),
  err: (text) => console.error(text),
  openBrowser: openInBrowser,
}).then((code) => {
  if (code !== undefined) process.exitCode = code;
});
