import { makeWorkspace, relevance, search } from './workspace.mjs';

const maxSteps = 62;
export const formats = ['brief', 'checklist'];
const ranked = items => items.sort((a, b) => b.weight - a.weight || a.index - b.index);

export function optionsFor(ws, state) {
  const offer = (op, label, attrs = {}) => ({ op, label, ...attrs });
  if (!state.plan.length) return formats.flatMap(format => ws.requirements.slice(0, 2).map(requirement =>
    offer('plan', 'Plan a ' + format + ', starting with ' + requirement.label, { format, first: requirement.id })));
  if (state.verified) return [offer('handoff', 'Hand off the checked artifact')];
  const req = ws.requirements.find(item => item.id === state.plan[state.current]);
  if (!req) return [offer('verify', 'Check citations and requirement coverage')];
  const run = state.work[req.id];
  const queries = [...new Set([req.terms.join(' '), req.terms.slice(0, 2).join(' ')])];
  const searchOptions = () => queries.filter(query => !run.searched.includes(query))
    .map(query => offer('search', 'Search for ' + query, { query }));
  if (!run.searched.length) return searchOptions();
  const read = ranked(run.hits.filter(id => !run.read.includes(id)).map((id, index) => {
    const passage = ws.passages.find(item => item.id === id);
    return { passage, index, weight: relevance(req, passage) };
  })).slice(0, 3).map(({ passage }) =>
    offer('read', 'Read ' + passage.id + ' · ' + passage.quote.slice(0, 90), { id: passage.id }));
  const cite = run.read.filter(id => !run.evidence.includes(id)).map(id => {
    const passage = ws.passages.find(p => p.id === id);
    return offer('cite', 'Cite ' + id + ' · ' + passage.quote.slice(0, 105), { id });
  });
  if (run.evidence.length >= 2) return [offer('draft', 'Draft this section with the verified excerpts')];
  const finish = run.evidence.length ? [offer('draft', 'Draft this section with the selected evidence')] : [];
  if (!read.length && !cite.length && !finish.length) {
    const further = searchOptions();
    return further.length ? further : [offer('gap', 'Flag this requirement for human follow-up')];
  }
  const decline = run.read.length && !run.evidence.length
    ? [offer('gap', 'Flag this requirement if the excerpts do not answer it')] : [];
  return [...cite, ...read, ...finish, ...decline];
}

function start(ws, format) {
  return { task: ws.task, format: null, preferred: format, plan: [], current: 0, verified: null, done: false,
    sections: [], work: Object.fromEntries(ws.requirements.map(req => [req.id, {
      searched: [], hits: [], read: [], evidence: [],
    }])), trace: [] };
}

function verify(ws, sections) {
  const checks = ws.requirements.map(requirement => {
    const record = sections.find(item => item.id === requirement.id);
    if (!record?.evidence.length) return { id: requirement.id, status: 'gap' };
    const citationsValid = record.evidence.every(citation => {
      const source = ws.passages.find(item => item.id === citation.id);
      return source && source.quote === citation.quote && source.name === citation.name &&
        source.line === citation.line && relevance(requirement, source) >= Math.min(2, requirement.terms.length);
    });
    return { id: requirement.id, status: citationsValid ? 'supported' : 'invalid' };
  });
  return { checks, supported: checks.filter(item => item.status === 'supported').length, total: checks.length };
}

function perform(ws, state, action) {
  const req = ws.requirements.find(item => item.id === state.plan[state.current]);
  const run = req && state.work[req.id];
  let result;
  switch (action.op) {
    case 'plan':
      state.format = action.format;
      state.plan = [action.first, ...ws.requirements.map(item => item.id).filter(id => id !== action.first)];
      result = { format: state.format, steps: state.plan.map(id => ({ id, label: ws.requirements.find(item => item.id === id).label })) };
      break;
    case 'search': {
      const found = search(ws, req, action.query);
      run.searched.push(action.query);
      run.hits = [...new Set([...run.hits, ...found.map(item => item.id)])];
      result = { requirement: req.id, query: action.query, matches: found.map(item => item.id) };
      break;
    }
    case 'read': {
      run.read.push(action.id);
      const { id, name, line, quote } = ws.passages.find(item => item.id === action.id);
      result = { id, name, line, quote };
      break;
    }
    case 'cite':
      run.evidence.push(action.id);
      result = { requirement: req.id, citation: action.id };
      break;
    case 'draft':
    case 'gap': {
      const evidence = run.evidence.map(id => {
        const { name, line, quote } = ws.passages.find(item => item.id === id);
        return { id, name, line, quote };
      });
      state.sections.push({ id: req.id, requirement: req.label, evidence });
      state.current++;
      result = { requirement: req.id, citations: evidence.length };
      break;
    }
    case 'verify':
      state.verified = verify(ws, state.sections);
      result = state.verified;
      break;
    case 'handoff':
      state.done = true;
      result = { status: state.verified.supported === state.verified.total ? 'ready' : 'needs_review' };
      break;
  }
  state.trace.push({ tool: action.op, result });
  return result;
}

export function offlineChooser({ options, preferred }) {
  if (options[0].op === 'plan') return options.findIndex(option => option.format === preferred);
  const drafted = options.findIndex(option => option.op === 'draft');
  return drafted === -1 ? 0 : drafted;
}

export async function runTask(input, { choose = offlineChooser, planner = 'browser', onStep = () => {}, signal } = {}) {
  const ws = makeWorkspace(input);
  const preferred = input.format ?? 'brief';
  if (!formats.includes(preferred)) throw new Error('Choose a brief or checklist.');
  const state = start(ws, preferred);
  let stopped;
  try {
    for (let step = 0; step < maxSteps && !state.done; step++) {
      signal?.throwIfAborted();
      const options = optionsFor(ws, state);
      const index = await choose({
        task: ws.task, preferred, requirement: ws.requirements.find(item => item.id === state.plan[state.current])?.label,
        options: structuredClone(options), last: structuredClone(state.trace.at(-1)), signal,
      });
      signal?.throwIfAborted();
      if (!Number.isInteger(index) || !options[index]) throw new Error('Planner chose a tool outside the current options.');
      const result = perform(ws, state, options[index]);
      const selectedBy = options.length === 1 ? 'controller' : planner;
      state.trace.at(-1).selectedBy = selectedBy;
      onStep({ number: step + 1, tool: options[index].op, selectedBy, result: structuredClone(result) });
    }
    if (!state.done) stopped = 'Tool budget reached.';
  } catch (error) {
    stopped = signal?.aborted ? 'Run cancelled.' : String(error?.message ?? error);
  }
  const verification = verify(ws, state.sections);
  return {
    schema: 'briefwork-run/v1', task: ws.task, format: state.format ?? preferred, planner,
    status: stopped ? 'stopped' : verification.supported === verification.total ? 'ready' : 'needs_review',
    ...(stopped && { stopped }), plan: (state.plan.length ? state.plan : ws.requirements.map(item => item.id))
      .map(id => ({ id, label: ws.requirements.find(item => item.id === id).label })),
    sources: ws.sources, sections: state.sections, verification, trace: state.trace,
  };
}
