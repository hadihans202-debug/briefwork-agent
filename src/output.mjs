const singleLine = value => String(value).replace(/[\r\n]+/g, ' ').replace(/[<>]/g, c => c === '<' ? '&lt;' : '&gt;');
const verbatim = value => singleLine(value).replace(/([\\\x60*_\[\]])/g, '\\$1');

export function markdown(run) {
  const lines = ['# ' + singleLine(run.task), '', 'Status · ' + run.status.replaceAll('_', ' '),
    'Source checks · ' + run.verification.supported + '/' + run.verification.total, ''];
  if (run.stopped) lines.push('Run stopped · ' + singleLine(run.stopped), '');
  for (const item of run.plan) {
    const section = run.sections.find(entry => entry.id === item.id);
    const evidence = section?.evidence ?? [];
    lines.push(run.format === 'checklist' ? '- [' + (evidence.length ? 'x' : ' ') + '] ' + verbatim(item.label)
      : '## ' + verbatim(item.label), '');
    if (!evidence.length) lines.push('Source support still needed.', '');
    for (const citation of evidence) {
      lines.push('> ' + verbatim(citation.quote), '', 'Source · ' + verbatim(citation.name) + ' · line ' +
        citation.line + ' · ' + citation.id, '');
    }
  }
  return lines.join('\n');
}
