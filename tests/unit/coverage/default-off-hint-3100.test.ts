import { describe, expect, it } from 'vitest';
import { detect_declared_lists } from '../../../src/core/coverage/merge.js';

// No-regression (#123): with nothing opted in, the hint reads exactly as it did in 3.9.0.
describe('declared-list hint is unchanged from 3.9.0', () => {
  it('schedules hint keeps the 3.9.0 wording', () => {
    const cron = ['"0 1 * * *"', '"0 2 * * *"', '"0 3 * * *"'].join('\n');
    const [found] = detect_declared_lists(new Map([['src/beat/schedule.py', cron]]));
    expect(found!.suggestion).toBe('src/beat/schedule.py declares 3 schedules: generate the reference from the code (or point the doc at it) instead of writing them out, so it cannot go stale');
  });
});
