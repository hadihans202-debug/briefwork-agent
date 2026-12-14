import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runTask, offlineChooser } from '../src/engine.mjs';
import { makeWorkspace } from '../src/workspace.mjs';
import { markdown } from '../src/output.mjs';
import { ollamaChooser } from '../src/ollama.mjs';
import { makeServer } from '../src/server.mjs';

const sample = JSON.parse(await readFile(new URL('../examples/warehouse-handoff.json', import.meta.url), 'utf8'));

test('takes a brief through planning, source reads, a draft, verification and handoff', async () => {
  const run = await runTask(sample);
  assert.equal(run.status, 'needs_review');
  assert.deepEqual(run.verification.checks.map(item => item.status), ['supported','supported','gap']);
  assert.equal(run.sections[0].evidence[0].line, 1);
  assert.match(run.sections[0].evidence[0].quote, /11:30/);
  assert.equal(run.trace.at(-2).tool, 'verify');
  assert.equal(run.trace.at(-1).tool, 'handoff');
  assert.match(markdown(run), /Source support still needed/);
});

test('does useful work for a new task and new sources', async () => {
  const run = await runTask({task:'Review summer lab inventory', format:'checklist',
    requirements:['Where are the spare microscope lenses?'],
    sources:[{name:'lab.md', text:'Spare microscope lenses are in cabinet C, shelf 2.'}]});
  assert.equal(run.status, 'ready');
  assert.equal(run.format, 'checklist');
  assert.match(markdown(run), /\[x\] Where are the spare microscope lenses/);
  assert.match(markdown(run), /cabinet C/);
});

test('an unrelated use of one word does not satisfy a detailed question', async () => {
  const run = await runTask({task:'Review changes', requirements:['Which carrier pickup window changed?'],
    sources:[{name:'a.txt', text:'The carrier was listed yesterday.\nOther teams reviewed the window display.'},
      {name:'b.txt', text:'Pickup was discussed in a separate meeting.'}]});
  assert.equal(run.status, 'needs_review');
  assert.equal(run.verification.supported, 0);
});

test('planner controls the format and order within the offered choices', async () => {
  const seen = [];
  const run = await runTask(sample, {planner:'test adapter', choose:step => {
    if (step.options[0].op === 'plan') return 3;
    if (!seen.some(event => event.tool === 'search')) assert.equal(step.requirement, sample.requirements[1]);
    return offlineChooser(step);
  }, onStep:step => seen.push(step)});
  assert.equal(run.format, 'checklist');
  assert.equal(run.sections[0].id, 'R2');
  assert.equal(seen[0].selectedBy, 'test adapter');
  assert.equal(seen.find(step => step.tool === 'verify').selectedBy, 'controller');
});

test('rejects invented choices and keeps completed evidence after a provider error', async () => {
  const run = await runTask(sample, { choose: step => step.options[0].op === 'gap' ? 200 : offlineChooser(step) });
  assert.equal(run.status, 'stopped');
  assert.match(run.stopped, /outside the current options/);
  assert.equal(run.verification.supported, 2);
  assert.equal(run.trace.some(step => step.tool === 'handoff'), false);
  const stopped = await runTask(sample, { choose: () => { throw new Error('Provider unavailable'); } });
  assert.equal(stopped.stopped, 'Provider unavailable');
});

test('cancellation returns an explicitly incomplete artifact', async () => {
  const controller = new AbortController();
  const run = await runTask(sample, {
    signal: controller.signal,
    onStep: step => { if (step.tool === 'search') controller.abort(); },
  });
  assert.equal(run.status, 'stopped');
  assert.equal(run.stopped, 'Run cancelled.');
});

test('source references preserve original line numbers and match exact quote text', async () => {
  const run = await runTask({task:'Inspect an order', requirements:['Which delivery date changed?'],
    sources:[{name:'notes.md', text:'\n\nDelivery date changed to Monday.'}]});
  assert.equal(run.sections[0].evidence[0].line, 3);
  assert.equal(run.sections[0].evidence[0].quote, 'Delivery date changed to Monday.');
  assert.throws(() => makeWorkspace({...sample, sources:[]}), /1–12/);
  assert.throws(() => makeWorkspace({...sample, requirements:[sample.requirements[0],sample.requirements[0]]}), /distinct/);
});

test('Ollama receives a constrained function and invalid tool responses are rejected', async () => {
  let output = 1;
  const choose = ollamaChooser('test-model', async (url, request) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/chat');
    const body = JSON.parse(request.body);
    assert.equal(body.tools[0].function.name, 'select_step');
    assert.deepEqual(body.tools[0].function.parameters.properties.index.enum, [0, 1]);
    return { ok:true, json: async () => ({
      message:{tool_calls:[{function:{name:'select_step',arguments:{index:output}}}]},
    }) };
  });
  const options = [{op:'read',label:'Read A'},{op:'read',label:'Read B'}];
  assert.equal(await choose({ options }), 1);
  output = 8;
  await assert.rejects(choose({ options }), /unavailable tool/);
});

test('loopback web server identifies the browser mode and denies other origins', async context => {
  const server = await makeServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise(resolve => server.close(resolve)));
  const address = 'http://127.0.0.1:' + server.address().port;
  const response = await fetch(address + '/api/mode');
  assert.deepEqual(await response.json(), { model:null });
  assert.equal((await fetch(address + '/api/mode', { headers:{ Origin:'https://example.test' } })).status, 403);
  assert.equal((await fetch(address + '/api/run', { method:'POST' })).status, 409);
});

test('the planner may flag an unresolved question after reading a candidate', async () => {
  const run = await runTask(sample, {
    choose: step => {
      const gap = step.options.findIndex(option => option.op === 'gap');
      return gap === -1 ? offlineChooser(step) : gap;
    },
  });
  assert.equal(run.verification.supported, 0);
  assert.equal(run.status, 'needs_review');
});
