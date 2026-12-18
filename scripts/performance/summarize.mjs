import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export function distribution(values) {
  const ordered = values.filter(Number.isFinite).sort((a, b) => a - b);
  const n = ordered.length;
  if (!n) return { n, median: null, p95: null, max: null };
  return { n, median: ordered[Math.ceil(0.5 * n) - 1],
    p95: ordered[Math.ceil(0.95 * n) - 1], max: ordered[n - 1] };
}

export function summarize(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!['sample', 'setup-failure'].includes(row.kind)) continue;
    if (row.kind === 'setup-failure' && row.stage === 'warmup') continue;
    const key = [row.mode, row.size, row.phase, row.name, row.transport ?? 'unspecified',
      row.timeline ? 'timeline' : 'base', row.fixtureVariant ?? 'standard'].join('/');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return Array.from(groups, ([key, samples]) => {
    const successes = samples.filter(row => row.kind === 'sample' && row.status === 'ok');
    const phase = samples[0].phase;
    const target = phase === 'warm' ? 30 : phase === 'cold' ? 3 : null;
    const failures = {};
    for (const row of samples) {
      if (row.kind === 'sample' && row.status === 'ok') continue;
      const status = row.kind === 'setup-failure' ? row.kind :
        row.reason === 'stale-before-input' ? row.reason : row.status;
      failures[status] = (failures[status] ?? 0) + 1;
    }
    return {
      key, failures,
      t1: distribution(successes.map(row => row.t1)), t2: distribution(successes.map(row => row.t2)),
      contentAfterFeedback: distribution(successes.map(row => row.contentAfterFeedback)),
      queue: distribution(successes.map(row => row.queue)),
      focusDelay: distribution(successes.map(row => row.focusDelay)),
      title: distribution(successes.map(row => row.title)),
      cold: phase === 'cold' ? successes.map(({ sampleId, t1, t2 }) => ({ sampleId, t1, t2 })) : undefined,
      sufficient: successes.length >= 30,
      target, meetsMinimumCount: target === null ? null : successes.length >= target,
    };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [root, out] = process.argv.slice(2);
  if (!root || !out) throw new Error('Usage: node summarize.mjs <local sample dir> <output prefix>');
  const rows = readdirSync(root).filter(name => /^(release|dev)-.*\.jsonl$/.test(name)).flatMap(name =>
    readFileSync(join(root, name), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)));
  if (!rows.length) throw new Error('No samples found');
  writeFileSync(`${out}.jsonl`, rows.map(row => JSON.stringify(row)).join('\n') + '\n', { flag: 'wx' });
  writeFileSync(`${out}.json`, JSON.stringify({
    groups: summarize(rows),
    frames: rows.filter(row => row.kind === 'frames').map(({ intervals, ...row }) => ({
      ...row, validMotion: row.validMotion ?? (row.widths[1] - row.widths[0] >= 100),
      intervals: distribution(intervals),
      over60HzBudget: intervals.length ? intervals.filter(ms => ms > 16.7).length / intervals.length : null,
    })),
    flows: rows.filter(row => row.kind === 'bridge-flow').map(({ samples, ...row }) => ({
      ...row, received: samples.length, missed: row.written - samples.length,
      rateReceived: samples.length / (row.duration / 1000),
      withoutDom: samples.filter(item => item.dom === undefined).length,
      withoutVisibleFrameProxy: samples.filter(item => item.frame === undefined).length,
      batches: [...Map.groupBy(samples.filter(item => item.dom !== undefined), item => item.dom).values()]
        .map(items => items.length),
      toFlush: distribution(samples.map(item => item.flush - item.received)),
      toDom: distribution(samples.map(item => item.dom - item.received)),
      toVisibleFrameProxy: distribution(samples.map(item => item.frame - item.received)),
    })),
  }, null, 2) + '\n', { flag: 'wx' });
}
