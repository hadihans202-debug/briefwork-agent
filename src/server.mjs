import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { runTask } from './engine.mjs';
import { ollamaChooser } from './ollama.mjs';

export async function makeServer(model) {
  const page = await readFile(new URL('../index.html', import.meta.url));
  const choose = model && ollamaChooser(model);
  return createServer({ requestTimeout: 30000 }, async (req, res) => {
    const host = req.headers.host;
    const origin = 'http://' + host;
    const send = (status, body, type = 'application/json') => {
      if (res.destroyed) return;
      res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store',
        'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    if (!/^127\.0\.0\.1:\d+$/.test(host ?? '') || (req.headers.origin && req.headers.origin !== origin)) {
      return send(403, { error: 'Open the loopback address printed in the terminal.' });
    }
    if (req.method === 'GET' && req.url === '/') return send(200, page, 'text/html; charset=utf-8');
    if (req.method === 'GET' && req.url === '/api/mode') return send(200, { model: model ?? null });
    if (req.method !== 'POST' || req.url !== '/api/run') return send(404, { error: 'Route not found.' });
    if (!choose) return send(409, { error: 'Start with --model to enable the local model.' });
    if (req.headers.origin !== origin || req.headers['content-type']?.split(';')[0] !== 'application/json') {
      return send(415, { error: 'Use the local page to submit a JSON task.' });
    }
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    let streamed = false;
    const line = item => { if (!res.destroyed) res.write(JSON.stringify(item) + '\n'); };
    try {
      let size = 0;
      const parts = [];
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > 3000000) {
          req.resume();
          return send(413, { error: 'Request too large.' });
        }
        parts.push(chunk);
      }
      const input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts)));
      streamed = req.headers.accept === 'application/x-ndjson';
      if (streamed) res.writeHead(200, { 'content-type':'application/x-ndjson; charset=utf-8',
        'cache-control':'no-store', 'x-content-type-options':'nosniff' });
      const result = await runTask(input, { choose, planner:'ollama', signal: controller.signal,
        onStep: streamed ? step => line({ step }) : undefined });
      if (streamed) { line({ result }); res.end(); }
      else send(200, result);
    } catch (error) {
      const problem = { error: String(error?.message ?? error) };
      if (streamed) { line(problem); res.end(); }
      else send(400, problem);
    }
  });
}
