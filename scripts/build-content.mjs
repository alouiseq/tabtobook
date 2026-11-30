// content.js must be a classic (non-module) script for chrome.scripting.executeScript({files}).
import { build } from 'esbuild';
await build({
  entryPoints: ['src/content.ts'],
  bundle: true,
  format: 'iife',
  target: 'chrome116',
  outfile: 'dist/content.js',
  minify: true,
  legalComments: 'eof',
});
console.log('built dist/content.js');
