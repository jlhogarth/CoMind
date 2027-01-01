// Build an offline founder view from an authorized, private Test query result.
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const [input, output] = process.argv.slice(2);
if (!input || !output || resolve(output).startsWith(resolve('../..') + '/'))
  throw Error('Select a private output outside Git');
const data = JSON.parse(readFileSync(input, 'utf8'));
const css = readFileSync('src/app/compute/compute.css', 'utf8');
const bundle = await build({
  stdin: {
    contents: `
  import {createRoot} from 'react-dom/client';
  import ComputePanel from './src/app/compute/ComputePanel';
  const snapshot=JSON.parse(document.getElementById('data').textContent);
  createRoot(document.getElementById('root')).render(<ComputePanel initial={snapshot}/>);
`,
    loader: 'tsx',
    resolveDir: process.cwd(),
  },
  bundle: true,
  jsx: 'automatic',
  write: false,
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
});
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>CoMind · Private compute capacity</title><style>body{margin:0}${css}</style>
<div id="root"></div><script type="application/json" id="data">${JSON.stringify(data).replaceAll('<', '\\u003c')}</script>
<script>${bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')}</script></html>`;
writeFileSync(output, html, { mode: 0o600 });
