const ignored = new Set('a an and are as at be by can did do does for from had has have how i in is it its list make of on or our please provide see should show that the their them these they this to use was we were what when where which who will with would you your'.split(' '));

export function words(text) {
  return [...new Set((text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])
    .filter(word => !ignored.has(word)))];
}

function field(value, name, limit) {
  if (typeof value !== 'string' || value.includes('\0') || !value.trim() || value.length > limit) {
    throw new Error(name + ' must contain 1–' + limit + ' characters.');
  }
  return value.trim();
}

export function makeWorkspace(input) {
  const task = field(input?.task, 'Task', 300);
  if (!Array.isArray(input.requirements) || !input.requirements.length || input.requirements.length > 6) {
    throw new Error('Give 1–6 questions or checks.');
  }
  const requirements = input.requirements.map((item, index) => {
    const label = field(item, 'Requirement', 180);
    if (/[\r\n]/.test(label)) throw new Error('Keep each requirement on one line.');
    const terms = words(label);
    if (!terms.length) throw new Error('Each requirement needs at least one searchable word.');
    return { id: 'R' + (index + 1), label, terms };
  });
  if (new Set(requirements.map(item => item.label.toLowerCase())).size !== requirements.length) {
    throw new Error('Each requirement must be distinct.');
  }
  if (!Array.isArray(input.sources) || !input.sources.length || input.sources.length > 12) {
    throw new Error('Add 1–12 text or Markdown files.');
  }
  let total = 0;
  const passages = [];
  const sources = input.sources.map((item, index) => {
    const name = field(item?.name, 'Source name', 140);
    if (/[\r\n]/.test(name)) throw new Error('Use a one-line source name.');
    field(item.text, 'Source text', 160000);
    total += item.text.length;
    if (total > 600000) throw new Error('Keep the combined source text below 600,000 characters.');
    const id = 'S' + (index + 1);
    for (const [i, raw] of item.text.replace(/\r\n?/g, '\n').split('\n').entries()) {
      const line = raw.trim();
      if (!line) continue;
      for (let offset = 0; offset < line.length; offset += 420) {
        const quote = line.slice(offset, offset + 420);
        const part = Math.floor(offset / 420) + 1;
        passages.push({ id: id + 'L' + (i + 1) + (part > 1 ? 'P' + part : ''),
          source: id, name, line: i + 1, quote, terms: words(quote) });
        if (passages.length > 10000) throw new Error('Keep the source pack below 10,000 searchable passages.');
      }
    }
    return { id, name };
  });
  return { task, requirements, sources, passages };
}

export function relevance(requirement, passage) {
  return requirement.terms.filter(term => passage.terms.includes(term)).length;
}

export function search(workspace, requirement, query) {
  const tokens = words(query);
  const matches = workspace.passages.map(passage => ({
    passage, score: tokens.filter(token => passage.terms.includes(token)).length,
  })).filter(hit => hit.score && relevance(requirement, hit.passage) >= Math.min(2, requirement.terms.length))
    .sort((a, b) => b.score - a.score || relevance(requirement, b.passage) - relevance(requirement, a.passage));
  return matches.slice(0, 5).map(({ passage }) => passage);
}
