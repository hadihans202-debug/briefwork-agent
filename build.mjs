import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
const read = async path => (await readFile(new URL(path, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const [page, css, fixture, replay, ...modules] = await Promise.all([
  read('web/page.html'), read('web/style.css'), read('examples/warehouse-handoff.json'),
  read('examples/ollama-run.json').catch(error => { if (error.code === 'ENOENT') return 'null'; throw error; }),
  ...['src/workspace.mjs','src/engine.mjs','src/output.mjs','web/app.mjs'].map(read),
]);
const data = text => JSON.stringify(JSON.parse(text)).replace(/</g, '\\u003c');
const script = '\n"use strict";\nconst SAMPLE = ' + data(fixture) + ';\nconst REPLAY = ' + data(replay) + ';\n' +
  modules.map(value => value.replace(/^import .*;\n/gm,'').replace(/^export /gm,'').trim()).join('\n\n') + '\n';
if (/<\/script/i.test(script)) throw new Error('Unexpected closing script tag.');
const hash = createHash('sha256').update(script).digest('base64');
await writeFile(new URL('index.html', import.meta.url), page.replace('SCRIPT_HASH',()=>hash)
  .replace('/* STYLE */',()=>css.trim()).replace('/* SCRIPT */',()=>script));
console.log('Built standalone index.html');
