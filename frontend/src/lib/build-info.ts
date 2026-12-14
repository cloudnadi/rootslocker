import { env } from './env';

/** What was deployed: baked in at build time by scripts/deploy-frontend.sh (see docs/releases.md). */
export interface BuildInfo {
  /** Release tag such as `v1.4.0`, or `v1.4.0-3-gabc1234` for a build 3 commits after it. Empty for a local build. */
  version: string;
  /** Short commit SHA of the build. Empty for a local build. */
  commit: string;
  /** dev, staging, production, local or test. */
  stage: string;
}

export function readBuildInfo(
  source: Record<string, string | undefined>,
  stage: string,
): BuildInfo {
  return {
    version: (source.NEXT_PUBLIC_APP_VERSION ?? '').trim(),
    commit: (source.NEXT_PUBLIC_COMMIT_SHA ?? '').trim().slice(0, 12),
    stage,
  };
}

/** One line for the admin sidebar, e.g. `v1.4.0 · staging`; a build without a release tag shows `dev`. */
export function buildLabel(info: BuildInfo): string {
  return `${info.version || 'dev'} · ${info.stage}`;
}

// Next inlines each NEXT_PUBLIC_* reference at build time, so they are named one by one here.
export const buildInfo = readBuildInfo(
  {
    NEXT_PUBLIC_APP_VERSION: process.env.NEXT_PUBLIC_APP_VERSION,
    NEXT_PUBLIC_COMMIT_SHA: process.env.NEXT_PUBLIC_COMMIT_SHA,
  },
  env.stage,
);
