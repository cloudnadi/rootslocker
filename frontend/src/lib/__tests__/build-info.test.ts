import { describe, expect, it } from 'vitest';
import { buildLabel, readBuildInfo } from '../build-info';

describe('build info', () => {
  it('reads the release version and short commit baked in by the deploy', () => {
    const info = readBuildInfo(
      { NEXT_PUBLIC_APP_VERSION: ' v1.4.0 ', NEXT_PUBLIC_COMMIT_SHA: 'abc1234def5678901234' },
      'production',
    );
    expect(info).toEqual({ version: 'v1.4.0', commit: 'abc1234def56', stage: 'production' });
    expect(buildLabel(info)).toBe('v1.4.0 · production');
  });

  it('labels a build after the last tag with its describe string', () => {
    expect(
      buildLabel(readBuildInfo({ NEXT_PUBLIC_APP_VERSION: 'v1.4.0-3-gabc1234' }, 'staging')),
    ).toBe('v1.4.0-3-gabc1234 · staging');
  });

  it('shows dev for a local build without a version', () => {
    const info = readBuildInfo({}, 'local');
    expect(info).toEqual({ version: '', commit: '', stage: 'local' });
    expect(buildLabel(info)).toBe('dev · local');
  });
});
