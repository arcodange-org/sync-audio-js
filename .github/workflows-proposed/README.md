# Proposed workflow replacements

These three files replace their counterparts in `.github/workflows/`. They
are staged here because the credential used to open the pull request lacks
the `workflow` scope, so it cannot modify files under `.github/workflows/`.

Apply them with:

```bash
mv .github/workflows-proposed/*.yml .github/workflows/
rmdir .github/workflows-proposed 2>/dev/null || rm -rf .github/workflows-proposed
```

Then delete this directory.

## Why they change

Every quality gate in CI was configured so that it could not fail, which is
why the defects fixed in this branch went unreported.

**`ci.yml`** — the job was named "Test and Lint" but ran neither: its only
step was `npm run build`. No lint error and no failing test could block a
merge. It now runs lint, typecheck and the unit tests as blocking steps.

**`qa.yml`** — the job set `continue-on-error: true` *and* suffixed every
command with `|| echo "..."`. Two independent layers of masking meant the
Playwright suite had no channel through which to report a failure. Both are
removed, and the browser install no longer falls back to `|| echo
"Playwright install skipped"` (which let the tests run with no browser).

**`release.yml`** — ran `npx tsc --noEmit || true` and
`npx eslint src/**/*.js --no-eslintrc ... || true`. Beyond the `|| true`,
`--no-eslintrc` discarded the project's own rules, so the lint step was
inert even had it been allowed to fail. A release could therefore publish
code that neither typechecks nor lints. Both now run through the package
scripts and block the publish.

The release notes template also claimed a "Database of 50+ Bluetooth
headphone latencies"; the database holds 35 entries, and the wording is
corrected.
