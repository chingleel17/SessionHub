import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { distribution, summarize } from './summarize.mjs';

test('nearest-rank quantiles with null, non-finite, empty and even-sized input', () => {
  assert.deepEqual(distribution([12, 0, null, NaN, Infinity, 10, 9]), { n: 4, median: 9, p95: 12, max: 12 });
  assert.deepEqual(distribution([]), { n: 0, median: null, p95: null, max: null });
  assert.equal(distribution(Array.from({ length: 30 }, (_, i) => i + 1)).p95, 29);
});

test('preparation failures, warm-up, opposite direction and cold runs stay separate', () => {
  const base = { mode: 'release', size: 'normal', phase: 'warm', name: 'a-to-b', kind: 'sample' };
  const groups = summarize([
    { ...base, status: 'ok', t1: 11, t2: 17 },
    { ...base, status: 'timeout', t1: 500 },
    { ...base, kind: 'setup-failure', status: 'interrupted' },
    { ...base, kind: 'setup-failure', stage: 'warmup', status: 'interrupted' },
    { ...base, kind: 'warmup', status: 'ok', t1: 500, t2: 500 },
    { ...base, phase: 'cold', status: 'ok', sampleId: 'cold-1', t1: 30, t2: 40 },
    { ...base, phase: 'smoke', status: 'ok', t1: 9, t2: 9 },
    { ...base, name: 'b-to-a', status: 'ok', t1: 5, t2: 10 },
    { ...base, size: 'large', status: 'ok', t1: 6, t2: 7 },
    { ...base, size: 'large', fixtureVariant: 'normal-spec-count', status: 'ok', t1: 7, t2: 8 },
    { ...base, timeline: true, status: 'ok', t1: 8, t2: 9 },
  ]);
  assert.equal(groups.length, 7);
  assert.deepEqual(groups[0].failures, { timeout: 1, 'setup-failure': 1 });
  assert.equal(groups[0].t1.max, 11);
  assert.equal(groups[0].sufficient, false);
  assert.deepEqual(groups[1].cold, [{ sampleId: 'cold-1', t1: 30, t2: 40 }]);
});
