# qodana pin-rationale comment must match uses pin version

## Decided
When bumping JetBrains/qodana-action pin in worker-qodana-scan.yml, also update the adjacent rationale comment (「pin 到等价 commit（v…）」 and the @vYYYY.M movable-branch mention) so it matches the `# v…` annotation on the uses line.

## Tried and ruled out
Leaving the historical v2026.2.0 rationale while only updating the uses pin — review finding #374 / PR #349 showed the stale comment contradicts the new version.

## Watch out
Dependabot bumps of qodana-action often refresh the SHA + inline `# v…` tag comment but leave the Chinese rationale line above untouched.
