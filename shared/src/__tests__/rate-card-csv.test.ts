import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = join(__dirname, '../../../scripts/rate-card-to-json.mjs');
const head = 'carrier,zone,countries,min_days,max_days,from_kg,up_to_kg,amount_inr,rate_per_kg_inr\n';

function run(rows: string[], strict: boolean) {
  const f = join(mkdtempSync(join(tmpdir(), 'rc-')), 'rc.csv');
  writeFileSync(f, head + rows.join('\n') + '\n');
  return spawnSync('node', [script, f, ...(strict ? ['--strict'] : [])], { encoding: 'utf8' });
}

describe('rate-card-to-json gap detection', () => {
  const gap = ['DHL,Japan,JP,3,7,,0.5,1000,', 'DHL,Japan,JP,3,7,,1,,', 'DHL,Japan,JP,3,7,,1.5,2000,'];
  it('warns about a missing step but succeeds', () => {
    const r = run(gap, false);
    expect(r.status).toBe(0);
    expect(r.stderr).toMatch(/no price for 1 step/);
  });
  it('fails in strict mode', () => {
    expect(run(gap, true).status).toBe(1);
  });
  it('passes a complete zone in strict mode', () => {
    expect(run(['DHL,Japan,JP,3,7,,0.5,1000,', 'DHL,Japan,JP,3,7,,1,1500,'], true).status).toBe(0);
  });
});
