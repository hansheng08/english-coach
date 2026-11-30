import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { mergeMainStepProblems, MERGE_STEP } from './merge-main-step.mjs';

const real = readFileSync(new URL('../.github/workflows/claude-run-task.yml', import.meta.url), 'utf8');

const STEP = [
  `      - name: ${MERGE_STEP}`,
  '        env:',
  '          TASK: ${{ github.event.client_payload.task }}',
  '        run: bash "${RUNNER_TEMP}/trusted/.github/scripts/run-task-merge-main.sh"',
  '',
].join('\n');

// Insert `step` just before the step named `before`.
function insertBefore(yml, before, step) {
  const marker = `      - name: ${before}\n`;
  const at = yml.indexOf(marker);
  if (at < 0) throw new Error(`marker not found: ${before}`);
  return `${yml.slice(0, at)}${step}\n${yml.slice(at)}`;
}

const good = insertBefore(real, 'Start local Supabase for pnpm db:test', STEP);

describe('mergeMainStepProblems', () => {
  it('(AC-O34-10) (TC-13) a workflow with the step after the branch checkout and before Claude passes', () => {
    expect(mergeMainStepProblems(good)).toEqual([]);
  });

  it('(AC-O34-10) (TC-13) (AC-O34-13) (TC-16) work-tree path, after Claude, missing, duplicated, fail-open, or bad input is rejected', () => {
    const relative = good.replace('"${RUNNER_TEMP}/trusted/.github/scripts/run-task-merge-main.sh"', '.github/scripts/run-task-merge-main.sh');
    expect(mergeMainStepProblems(relative).length).toBeGreaterThan(0);
    const afterClaude = insertBefore(real, 'Summarize permission denials', STEP);
    expect(mergeMainStepProblems(afterClaude).join('\n')).toMatch(/before "Run Claude Code"/);
    const beforeCheckout = insertBefore(real, 'Check out existing task branch', STEP);
    expect(mergeMainStepProblems(beforeCheckout).join('\n')).toMatch(/after "Check out existing task branch"/);
    expect(mergeMainStepProblems(real).join('\n')).toMatch(/exactly once/);
    expect(mergeMainStepProblems(insertBefore(good, 'Start local Supabase for pnpm db:test', STEP)).join('\n')).toMatch(/exactly once/);
    const failOpen = good.replace(`      - name: ${MERGE_STEP}\n`, `      - name: ${MERGE_STEP}\n        continue-on-error: true\n`);
    expect(mergeMainStepProblems(failOpen).join('\n')).toMatch(/continue-on-error/);
    const wrongScript = good.replace('run-task-merge-main.sh', 'other.sh');
    expect(mergeMainStepProblems(wrongScript).length).toBeGreaterThan(0);
    for (const bad of ['', '   ', 'no steps here', null, undefined, 42]) {
      expect(mergeMainStepProblems(bad).length).toBeGreaterThan(0);
    }
  });
});
