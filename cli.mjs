#!/usr/bin/env node
import { once } from 'node:events';
import { mkdir, open, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { runTask } from './src/engine.mjs';
import { markdown } from './src/output.mjs';
import { ollamaChooser } from './src/ollama.mjs';
import { makeServer } from './src/server.mjs';

async function readTask(path) {
  const file = await open(path, 'r');
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > 3000000) throw new Error('Use a regular task JSON under 3 MB.');
    const buffer = Buffer.alloc(info.size + 1);
    let count = 0;
    while (count < buffer.length) {
      const { bytesRead } = await file.read(buffer, count, buffer.length - count, null);
      if (!bytesRead) break;
      count += bytesRead;
    }
    if (count !== info.size) throw new Error('The input file changed while being read.');
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, count)));
  } finally { await file.close(); }
}

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    model: { type: 'string' }, out: { type: 'string' }, port: { type: 'string' }, help: { type: 'boolean' },
  } });
  const [command, input, extra] = positionals;
  if (!command || values.help) {
    console.log('node cli.mjs run TASK.json [--model MODEL] [--out NEW_DIRECTORY]\nnode cli.mjs serve [--model MODEL] [--port 3890]');
    return;
  }
  if (command === 'run' && input && !extra) {
    const choose = values.model ? ollamaChooser(values.model) : undefined;
    const result = await runTask(await readTask(input), { choose, planner: values.model ? 'ollama' : 'offline' });
    if (values.out) {
      await mkdir(values.out);
      await writeFile(join(values.out, 'brief.md'), markdown(result), { flag: 'wx' });
      await writeFile(join(values.out, 'run.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
      console.log(result.status + ' · ' + values.out);
    } else console.log(JSON.stringify(result, null, 2));
    if (result.status === 'stopped') process.exitCode = 2;
    else if (result.status === 'needs_review') process.exitCode = 1;
    return;
  }
  if (command !== 'serve' || input) throw new Error('Use --help.');
  const port = Number(values.port ?? 3890);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Choose a valid TCP port.');
  const server = await makeServer(values.model);
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  console.log('Briefwork Agent · http://127.0.0.1:' + server.address().port);
}

main().catch(error => { console.error(error.message); process.exitCode = 2; });
