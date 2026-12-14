import { makeWorkspace } from '../src/workspace.mjs';
import { runTask } from '../src/engine.mjs';
import { markdown } from '../src/output.mjs';

const $ = id => document.getElementById(id);
const h = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
})[c]);
const toolNames = {plan:'Plan',search:'Search sources',read:'Read source line',cite:'Select citation',
  draft:'Draft section',gap:'Record gap',verify:'Check evidence',handoff:'Prepare handoff'};
let sources = [], results, active, localModel, sourceRevision = 0;

function status(message = '', error = false) {
  $('notice').textContent = message;
  $('notice').classList.toggle('error', error);
}
function renderSources() {
  $('sources').innerHTML = sources.map(({ name }, index) => '<div class="source"><span>' + h(name) +
    '</span><button type="button" data-source="' + index + '">Remove</button></div>').join('') ||
    '<p>Upload .txt or .md files, or paste text below.</p>';
}
function fill(value) {
  sourceRevision++;
  $('task').value = value.task;
  $('questions').value = value.requirements.join('\n');
  $('format').value = value.format;
  sources = structuredClone(value.sources);
  renderSources();
  invalidateResult();
}
function invalidateResult() {
  if (results) clearOutput('Run the updated task to prepare a new handoff.');
}
function clearOutput(placeholder = 'Working through the requirements…') {
  results = undefined;
  $('trace').replaceChildren();
  $('result').innerHTML = '<p>' + h(placeholder) + '</p>';
  $('download-md').disabled = $('download-json').disabled = true;
}

function traceStep(step) {
  const row = document.createElement('li');
  const result = step.result;
  const info = {
    plan: () => result.steps.map(item => item.id).join(' → ') + ' · ' + result.format,
    search: () => result.requirement + ' · ' + result.query + ' · ' + result.matches.length + ' result(s)',
    read: () => result.name + ' · line ' + result.line,
    cite: () => result.requirement + ' · ' + result.citation,
    draft: () => result.requirement + ' · ' + result.citations + ' citation(s)',
    gap: () => result.requirement,
    verify: () => result.supported + '/' + result.total + ' with supporting excerpts',
    handoff: () => result.status.replaceAll('_', ' '),
  };
  row.innerHTML = '<strong>' + h(toolNames[step.tool]) + '</strong>' + (step.selectedBy === 'ollama' ? ' <small>· Model choice</small>' : '') + '<p class="trace-meta">' +
    h(info[step.tool]?.() ?? '') + '</p>';
  $('trace').append(row);
  $('trace').scrollTop = $('trace').scrollHeight;
}

function renderResult(run) {
  results = run;
  const label = { ready:'Ready for review', needs_review:'Review required', stopped:'Run stopped' }[run.status];
  $('result').innerHTML = '<div class="outcome"><strong>' + h(label) + '</strong><p>' +
    run.verification.supported + '/' + run.verification.total + ' questions have cited evidence.</p>' +
    (run.stopped ? '<p>' + h(run.stopped) + '</p>' : '') + '</div>' +
    run.plan.map(item => {
      const section = run.sections.find(row => row.id === item.id);
      const evidence = section?.evidence ?? [];
      return '<article class="section"><h3>' + h(item.label) + '</h3>' +
        (evidence.length ? evidence.map(citation => '<blockquote>' + h(citation.quote) +
          '</blockquote><small>' + h(citation.name) + ' · line ' + citation.line + ' · ' + h(citation.id) + '</small>').join('') :
          '<p class="gap">Source support still needed.</p>') + '</article>';
    }).join('');
  $('download-md').disabled = $('download-json').disabled = false;
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function localRun(input, signal) {
  const response = await fetch('/api/run', { method:'POST',
    headers:{ 'Content-Type':'application/json', Accept:'application/x-ndjson' }, body:JSON.stringify(input), signal });
  if (!response.ok) throw new Error((await response.json()).error ?? 'Local model request failed.');
  const stream = response.body.pipeThrough(new TextDecoderStream());
  let pending = '', final;
  function consume(line) {
    if (!line) return;
    const item = JSON.parse(line);
    if (item.step) traceStep(item.step);
    if (item.result) final = item.result;
    if (item.error) throw new Error(item.error);
  }
  for await (const chunk of stream) {
    pending += chunk;
    const lines = pending.split('\n');
    pending = lines.pop();
    lines.forEach(consume);
  }
  consume(pending);
  if (!final) throw new Error('Local stream ended before the handoff.');
  return final;
}

$('sources').onclick = event => {
  const button = event.target.closest('button[data-source]');
  if (button && !active) { sources.splice(Number(button.dataset.source), 1); renderSources(); invalidateResult(); }
};
$('example').onclick = () => { if (!active) { fill(SAMPLE); status('Example loaded. Run the task or edit the brief.'); } };
$('files').onchange = async event => {
  const chosen = [...event.target.files];
  event.target.value = '';
  if (active || !chosen.length) return;
  const revision = sourceRevision;
  try {
    if (sources.length + chosen.length > 12 || chosen.some(file => file.size > 320000)) {
      throw new Error('Use up to 12 text files, each under 320 KB.');
    }
    const loaded = await Promise.all(chosen.map(async file => ({ name:file.name,
      text: new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()) })));
    if (active || revision !== sourceRevision) return;
    if (sources.length + loaded.length > 12) throw new Error('Keep up to 12 sources.');
    sources.push(...loaded);
    renderSources();
    invalidateResult();
    status('Added ' + loaded.length + ' source file(s).');
  } catch (error) { status(error.message, true); }
};
$('add-source').onclick = () => {
  if (active) return;
  const name = $('source-name').value.trim(), text = $('source-text').value;
  if (!name || !text.trim() || sources.length >= 12 || text.length > 160000) {
    return status('Add a named text source. Keep up to 12 sources and 160,000 characters per source.', true);
  }
  sources.push({ name, text });
  invalidateResult();
  $('source-name').value = $('source-text').value = '';
  renderSources();
  status('Source added.');
};

function currentInput() {
  return { task:$('task').value, requirements:$('questions').value.split('\n').map(line => line.trim()).filter(Boolean),
    format:$('format').value, sources:structuredClone(sources) };
}
$('save-task').onclick = () => {
  try {
    const task = currentInput();
    makeWorkspace(task);
    download('briefwork-task.json', JSON.stringify(task, null, 2) + '\n', 'application/json');
    status('Saved the task and its source text.');
  } catch (error) { status(error.message, true); }
};
$('open-task').onclick = () => { if (!active) $('task-file').click(); };
$('task-file').onchange = async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file || active) return;
  const revision = ++sourceRevision;
  try {
    if (file.size > 3000000) throw new Error('Use a task JSON under 3 MB.');
    const task = JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(await file.arrayBuffer()));
    makeWorkspace(task);
    task.format ??= 'brief';
    if (!['brief','checklist'].includes(task.format)) throw new Error('Unknown output format.');
    if (!active && revision === sourceRevision) { fill(task); status('Task and sources loaded.'); }
  } catch (error) { if (!active && revision === sourceRevision) status(error.message, true); }
};
$('run').onclick = async () => {
  if (active) return;
  const controller = new AbortController();
  active = controller;
  for (const field of document.querySelectorAll('.intake button, .intake input, .intake textarea, .intake select')) {
    field.disabled = field.id !== 'stop';
  }
  clearOutput();
  status(localModel ? 'Waiting for the local model…' : 'Running tools in this tab…');
  const input = currentInput();
  try {
    const run = localModel ? await localRun(input, controller.signal) : await runTask(input, {
      onStep:traceStep, signal:controller.signal,
      choose: async step => { await new Promise(resolve => setTimeout(resolve, 24)); return offlineChooser(step); },
    });
    renderResult(run);
    status(run.status === 'stopped' ? run.stopped : 'Handoff prepared.', run.status === 'stopped');
  } catch (error) {
    $('result').innerHTML = '<p>Run ended before the handoff.</p>';
    status(controller.signal.aborted ? 'Run cancelled.' : error.message, true);
  } finally {
    active = undefined;
    for (const field of document.querySelectorAll('.intake button, .intake input, .intake textarea, .intake select')) {
      field.disabled = field.id === 'stop';
    }
  }
};
for (const id of ['task','questions','format']) $(id).addEventListener('input', invalidateResult);
$('stop').onclick = () => active?.abort();
$('download-md').onclick = () => download('brief.md', markdown(results), 'text/markdown');
$('download-json').onclick = () => download('run.json', JSON.stringify(results, null, 2) + '\n', 'application/json');
if (REPLAY) {
  $('replay').hidden = false;
  $('replay').onclick = () => {
    if (active) return;
    fill(SAMPLE);
    clearOutput();
    REPLAY.trace.forEach(traceStep);
    renderResult(REPLAY);
    status('Recorded run from a local model. The browser displayed its saved tool trace.');
  };
}
if (location.protocol === 'http:' && location.hostname === '127.0.0.1') {
  fetch('/api/mode').then(res => res.json()).then(data => {
    localModel = data.model;
    $('mode').textContent = localModel ? 'Local Ollama · ' + localModel : 'Local browser tools';
  }).catch(() => {});
}
fill(SAMPLE);
