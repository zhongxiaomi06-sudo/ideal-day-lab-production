import { describe, expect, test } from 'vitest';
import {
  blankPlan, classifyLocally, copyPlan, DAY_MINUTES, importSummary, isPlan, MAX_BLOCKS, moveBlock,
  planFromDraft, resizeSharedBoundary, samplePlan, sanitizeForShare, splitBlock, validateBlocks,
} from './domain';

describe('DAYPRO-T-001 · time coverage', () => {
  test('the second block moves atomically from 400–430 to 405–435', () => {
    const day = samplePlan();
    const original = structuredClone(day);
    const next = moveBlock(day.blocks, day.blocks[1]!.id, 405)!;
    expect(next.slice(0, 3).map(b => [b.startMin, b.endMin])).toEqual([[0, 405], [405, 435], [435, 490]]);
    expect(day).toEqual(original);
    expect(isPlan({ ...day, blocks: next })).toBe(true);
    expect(next.map(b => b.id)).toEqual(day.blocks.map(b => b.id));
  });
  test('rejects midnight moves, fractional times and empty neighbours', () => {
    const { blocks } = samplePlan();
    for (const [i, start] of [[0, 5], [13, 1350], [1, 0], [1, 460], [1, 1.5], [1, Infinity]] as const) {
      expect(moveBlock(blocks, blocks[i]!.id, start)).toBeNull();
    }
    expect(resizeSharedBoundary(blocks, 0, NaN).ok).toBe(false);
  });
  test('all accepted interior positions preserve all IDs and exactly cover the day', () => {
    const { blocks } = samplePlan();
    let accepted = 0;
    for (const block of blocks) {
      for (let start = 0; start < DAY_MINUTES; start += 5) {
        const next = moveBlock(blocks, block.id, start);
        if (next) {
          accepted++;
          expect(validateBlocks(next)).toEqual([]);
          expect(next.map(b => b.id)).toEqual(blocks.map(b => b.id));
        }
      }
    }
    expect(accepted).toBeGreaterThan(300);
  });
  test('blank days can be split to the cap; subsequent splits are refused', () => {
    const plan = blankPlan('zh-CN');
    expect(plan.blocks[0]).toMatchObject({ categoryId: 'unallocated', startMin: 0, endMin: 1440 });
    while (plan.blocks.length < MAX_BLOCKS) {
      const candidate = plan.blocks.find(b => b.endMin - b.startMin > 1)!;
      const result = splitBlock(plan.blocks, candidate.id);
      if (!result.ok) throw new Error(result.code);
      plan.blocks = result.blocks;
    }
    expect(isPlan(plan)).toBe(true);
    expect(splitBlock(plan.blocks, plan.blocks[0]!.id).ok).toBe(false);
  });
  test('48 wishes do not produce an extra sleep block', () => {
    const plan = classifyLocally(Array(MAX_BLOCKS).fill('考试').join('，'), 'zh-CN');
    expect(plan.blocks).toHaveLength(MAX_BLOCKS);
    expect(isPlan(plan)).toBe(true);
    expect(plan.blocks.every(item => item.categoryId === 'work-study')).toBe(true);
  });
  test('legacy gaps, overlaps, duplicate IDs, empty days and invalid categories fail closed', () => {
    const plan = samplePlan();
    const [a, b] = plan.blocks;
    expect(validateBlocks([])).toContain('EMPTY_DAY');
    expect(validateBlocks([a!])).toContain('TIME_GAP');
    expect(validateBlocks([a!, { ...b!, startMin: 399 }])).toContain('TIME_OVERLAP');
    expect(validateBlocks([a!, { ...b!, id: a!.id }])).toContain('INVALID_ID');
    for (const blocks of [undefined, null, {}, [null], [...plan.blocks].reverse(), [{ ...a, categoryId: '__proto__', endMin: 1440 }]]) {
      expect(isPlan({ ...plan, blocks })).toBe(false);
    }
    expect(isPlan({ ...plan, title: '   ' })).toBe(false);
    expect(isPlan({ ...plan, updatedAt: 'bad date' })).toBe(false);
    expect(isPlan({ ...plan, planId: '..' })).toBe(false);
    expect(() => sanitizeForShare({ ...plan, blocks: [a!] })).toThrow('INVALID_PLAN');
    expect(planFromDraft({ schemaVersion: 1, blocks: [{ title: 'x', categoryId: 'constructor', durationMin: 1440 }] }, '')).toBeNull();
  });
});

describe('DAYPRO-T-004 · public summary files', () => {
  test('round-trips only public fields into an independent plan', () => {
    const plan = { ...classifyLocally('exam, lunch, walk'), title: 'private', notes: 'diary' };
    const summary = sanitizeForShare(plan);
    const json = JSON.stringify(summary);
    for (const privateField of [plan.planId, 'private', 'diary', 'exam', ...plan.blocks.map(b => b.id)]) {
      expect(json).not.toContain(privateField);
    }
    const imported = importSummary(JSON.parse(json), 'zh-CN')!;
    expect(isPlan(imported)).toBe(true);
    expect(sanitizeForShare(imported)).toEqual(summary);
    expect(imported.sourceText).toBeUndefined();
    expect(imported.notes).toBeUndefined();
    expect(imported.planId).not.toBe(plan.planId);
    expect(imported.blocks.every(b => !plan.blocks.some(old => old.id === b.id))).toBe(true);
    const copy = copyPlan(imported, 'Copy');
    expect(copy.planId).not.toBe(imported.planId);
    expect(copy.blocks[0]!.id).not.toBe(imported.blocks[0]!.id);
  });
  test('rejects wrong schema, extra fields, malicious categories and impossible minutes', () => {
    const valid = sanitizeForShare(blankPlan('en-US'));
    const block = valid.blocks[0]!;
    for (const candidate of [null, [], 'text', { ...valid, schemaVersion: 1 }, { ...valid, planId: 'private' },
      { ...valid, comparisonIds: ['unknown'] }, { ...valid, blocks: [] }, { ...valid, blocks: Array(49).fill(block) },
      ...[{ minutes: 0 }, { minutes: -5 }, { minutes: 90.5 }, { minutes: '1440' }, { minutes: 1439 },
        { minutes: 1441 }, { categoryId: 'constructor' }, { colorToken: 'red' }, { notes: 'x' }]
        .map(patch => ({ ...valid, blocks: [{ ...block, ...patch }] })),
    ]) expect(importSummary(candidate, 'en-US')).toBeNull();
  });
});
