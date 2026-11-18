// Bundles each Lambda entry point into dist/<name>/index.mjs (+ a zip is produced by Terraform's archive_file).
import { build } from 'esbuild';

const entries = {
  'customer-api': 'src/handlers/customer-api.ts',
  'admin-api': 'src/handlers/admin-api.ts',
  'public-api': 'src/handlers/public-api.ts',
  authorizer: 'src/handlers/authorizer.ts',
  'upload-verifier': 'src/handlers/upload-verifier.ts',
  'cognito-post-confirmation': 'src/handlers/cognito-post-confirmation.ts',
  'scheduled-jobs': 'src/handlers/scheduled-jobs.ts',
  'ship-check-worker': 'src/handlers/ship-check-worker.ts',
};

await Promise.all(
  Object.entries(entries).map(([name, entry]) =>
    build({
      entryPoints: [entry],
      outfile: `dist/${name}/index.mjs`,
      bundle: true,
      platform: 'node',
      target: 'node22',
      format: 'esm',
      sourcemap: true,
      minify: true,
      // AWS SDK v3 is provided by the Lambda nodejs22.x runtime.
      external: ['@aws-sdk/*'],
      banner: { js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" },
    }),
  ),
);
console.warn(`Built ${Object.keys(entries).length} Lambda bundles into dist/`);
