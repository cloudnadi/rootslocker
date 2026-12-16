# Releases and versions

Releases are [semantic version](https://semver.org) git tags on `main`: `vMAJOR.MINOR.PATCH`.

| Bump | When |
| --- | --- |
| `patch` (v1.4.0 → v1.4.1) | fixes only |
| `minor` (v1.4.1 → v1.5.0) | new features, nothing removed or changed incompatibly |
| `major` (v1.5.0 → v2.0.0) | a breaking change, such as an API change the old frontend or a partner cannot use |

## Where the version shows

The bottom left of the admin sidebar shows what each environment is running, for example:

```
v1.5.0 · production
3f2a9c1d7e4b
```

- The first line is the release and the environment (`dev`, `staging`, `production`).
- The second line is the commit the build came from.
- A build made a few commits after a release shows `v1.5.0-3-g3f2a9c1` (three commits after v1.5.0). That is normal on staging, which deploys every merge to `main`.
- `untagged` means the repository had no release tag yet, or the checkout had no tags. `dev · local` is a local build.

`scripts/deploy-frontend.sh` works the version out with `git describe --tags` and bakes it into the build as `NEXT_PUBLIC_APP_VERSION` and `NEXT_PUBLIC_COMMIT_SHA` (the environment is the existing `NEXT_PUBLIC_STAGE`). Set `APP_VERSION` or `COMMIT_SHA` to override them for a hand-run deploy. The deploy and publish-shop workflows check out the full history so the tags are there.

## Cutting a release

1. Merge to `main`; staging deploys and its smoke tests pass. Check staging.
2. **Actions → Release → Run workflow** on `main`. Choose `patch`, `minor` or `major`, or type an exact version (for the first release, `v1.0.0`).
   The workflow tags the head of `main` (`scripts/next-version.sh` works out the number and refuses a version that is not newer than the last), pushes the tag and publishes a GitHub release with notes generated from the merged pull requests.
3. Deploy production: **Actions → Deploy → Run workflow**, pick the release tag (for example `v1.5.0`) under "Use workflow from" (or `main` if nothing merged since the release), target `production`, type `production`. The admin sidebar then shows the new version. Deploying the tag ships exactly the release even if more has merged to `main` since.
   Check that the run has a **Deploy production** job. A production request on any other branch or tag, or without the confirmation word, fails with an error.

If something merged to `main` after the release was tagged, production shows `vX.Y.Z-N-g<sha>` instead of the plain tag, which tells you it is running more than the release. Cut another release first if that matters.

To see the next version without releasing: `scripts/next-version.sh minor`.
