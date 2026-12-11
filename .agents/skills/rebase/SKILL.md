---
name: rebase
description: Orchestrates a full upstream VS Code rebase for che-code. Updates version references, validates and fixes rebase rules against the new upstream, runs rebase.sh, handles remaining conflicts, and verifies the result. Use when asked to rebase, align with upstream, or update to a new VS Code release.
---

# Rebase che-code Against Upstream VS Code

End-to-end workflow for rebasing the che-code fork against a new upstream VS Code release. This skill coordinates three other skills (`validate-rebase-rules`, `fix-rebase-rules`, `test-rebase-rules`) along with `rebase.sh`.

## Input

The user provides the **target VS Code release** in one of three forms:

- **Full branch name:** `release/1.120` — used as-is
- **Short version:** `1.120` — expanded to `release/1.120`
- **Issue URL:** `https://github.com/eclipse-che/che/issues/23823` — fetch the issue title/body via `gh issue view -R eclipse-che/che <number>`, extract the version (pattern: `1.NNN.x` or `1.NNN`), expand to `release/1.NNN`

If the user provides an issue URL, store it for later use in the PR description ("What issues does this PR fix?" section).

If not provided, ask.

### Version validation

All three input forms go through the same validation:

1. **Format check:** the resolved value must match `release/1.NNN` (e.g. `release/1.120`)
2. **Greater-than check:** read `CURRENT_UPSTREAM_VERSION` from `rebase.sh`, parse numeric parts, the target must be strictly greater. For example, if `CURRENT_UPSTREAM_VERSION="release/1.116"` and the user provides `1.115`, inform them: "Version 1.115 is not valid — the current upstream version is already release/1.116"
3. **Upstream existence check:** verify the branch exists: `git ls-remote upstream-code refs/heads/release/1.NNN`

If all checks pass: proceed silently.
If any check fails: inform user what went wrong and ask for the correct version.

## Branch Management

After validating the target version:

1. Read `target_remote` from `.agents/skills/rebase/rebase-config.yaml` and ensure it is configured as a git remote named `target` (add it if not: `git remote add target <url>`)
2. Fetch the target remote's main: `git fetch target main`
3. Check current branch: `git branch --show-current`
4. If on `main`: create and switch to a new branch based on `target/main`:
   ```bash
   git checkout -b alignment-with-upstream-1-<version> target/main
   ```
   For example, target `release/1.120` produces branch `alignment-with-upstream-1-120`.
5. If already on the matching `alignment-with-upstream-1-<version>` branch: continue on it
6. If on any other branch (including a different `alignment-with-upstream-*`):
   - If there are uncommitted changes (`git status --porcelain`): warn the user and stop
   - If clean: create and switch to a new branch based on `target/main`

## Prerequisites

```bash
git remote get-url upstream-code || git remote add upstream-code https://github.com/microsoft/vscode
git fetch upstream-code
```

## Commit Strategy

Each logical step produces a separate commit following single responsibility. Every commit becomes a checkbox in the PR description. Conditional commits are only created when there is work to do.

1. **Update upstream version references** — `rebase.sh` (`PREVIOUS_UPSTREAM_VERSION`, `CURRENT_UPSTREAM_VERSION`)
2. **Pre-rebase conflict analysis** — `.rebase/<ver>/pre-rebase-report.md`
3. **Audit and update dependency pins (CVE fixes)** — `.rebase/<ver>/dependency-audit.md` + `.rebase/add/`, `.rebase/override/`, `code/` changes
4. **Create rebase rules for uncovered files** — new rebase rules + `elif` entries *(conditional)*
5. **Fix and update rebase rules** — fixed `.rebase/replace/` + missing `elif` entries *(conditional)*
6. **Rebase against upstream** — merge commit from `rebase.sh`
7. **Fix rebase errors** — npm install / EOVERRIDE fixes *(conditional)*
8. **Fix compilation errors** — code fixes *(conditional)*
9. **Update artifacts lock** — `build/artifacts/artifacts.lock.yaml`

## Reports

All reports are written to `.rebase/<version>/` (e.g. `.rebase/1.120/`). Create the directory at the start of the rebase:

```bash
mkdir -p .rebase/<version>
```

Reports generated during the process:
- `.rebase/<ver>/pre-rebase-report.md` — conflict classification from `pre-rebase.sh`
- `.rebase/<ver>/dependency-audit.md` — dependency pin audit results
- `.rebase/<ver>/rebase-errors.md` — Phase 2 errors if unfixed *(conditional)*
- `.rebase/<ver>/compilation-errors.md` — Phase 3 compilation errors if unfixed *(conditional)*

## Phase 1 — Prepare

### Step 1: Update version references in `rebase.sh`

Read `rebase.sh` and extract the current values:

- `PREVIOUS_UPSTREAM_VERSION` — the version that was previously rebased to
- `CURRENT_UPSTREAM_VERSION` — the version for the current/next rebase

Update them:

```bash
# PREVIOUS_UPSTREAM_VERSION becomes what was CURRENT_UPSTREAM_VERSION
# CURRENT_UPSTREAM_VERSION becomes the new target
```

For example, if CURRENT was `release/1.108` and the new target is `release/1.120`:

```
PREVIOUS_UPSTREAM_VERSION="release/1.108"
CURRENT_UPSTREAM_VERSION="release/1.120"
```

**Commit:** "Update upstream version references"

### Step 2: Fetch the new upstream branch

```bash
git fetch upstream-code <target-version>
```

### Step 3: Run pre-rebase validation

Run `pre-rebase.sh` to discover all conflicts and classify them:

```bash
bash pre-rebase.sh
```

This performs a trial subtree merge on a temp branch, classifies every conflicting file, and writes `.rebase/<ver>/pre-rebase-report.md`. The report starts with a raw list of all conflicting files, then categorizes them as:

- **RULED** — has `.rebase/` rules and an `elif` entry in `resolve_conflicts()`. Ready.
- **LOCK** — `package-lock.json` files. Auto-handled by the generic `resolve_package_lock` function.
- **TAKE_THEIRS** — no che-specific changes vs previous upstream. Safe to take upstream.
- **MISSING_ELIF** — has `.rebase/` rules but no `elif` entry. The smart fallback handles these, but explicit entries are recommended.
- **NEEDS_RULE** — che-specific changes exist but no `.rebase/` rule covers them. These are handled in Step 4.

If `pre-rebase.sh` exits with code 1, there are NEEDS_RULE files — proceed to Step 4.

**Commit:** "Pre-rebase conflict analysis" (includes the report file)

### Step 3b: Audit dependency pins

Audit all dependency version pins in `.rebase/add/` and `.rebase/override/` files against the new upstream. Follow the process in `.agents/skills/dependency-rebase-rules/SKILL.md`:

1. Compare every pinned version against what upstream uses at the target release
2. Classify each pin as ACTIVE, REDUNDANT, or OUTDATED
3. Write the audit report to `.rebase/<ver>/dependency-audit.md`
4. Apply recommended changes (remove redundant pins, move pins to override, update `code/` files)
5. After removing redundant pins, verify lock file stability (`npm install` should produce no changes)

Do not stop for user confirmation — apply changes and document everything in the report for review in the PR.

**Commit:** "Audit and update dependency pins (CVE fixes)" (includes the report + all pin changes)

### Step 4: Create missing rules (if NEEDS_RULE files exist)

For each NEEDS_RULE file in the pre-rebase report, use the `fix-rebase-rules` skill (read `.agents/skills/fix-rebase-rules/SKILL.md`), specifically its "Handling uncovered Che-specific changes" workflow:

1. Read the che-code file to understand the che-specific modification
2. Read the upstream file at `PREVIOUS_UPSTREAM_VERSION` to see the original code
3. Create a rule: `from` = upstream snippet, `by` = che-modified version
4. The rule kind (replace vs JSON merge) matches the file — classified by the `add-rebase-rules` skill's Rule kinds reference (read `.agents/skills/add-rebase-rules/SKILL.md`)
5. Also updates `rebase.sh` routing — adds the `elif` entry

If rule creation fails for a file: check whether that file actually conflicts in the rebase (from the pre-rebase report conflict list). If it conflicts, this is a real blocker — stop for manual review. If it does not conflict, log as ERROR in the pre-rebase report and continue.

**Commit (conditional):** "Create rebase rules for uncovered files"

### Step 5: Add missing elif entries (if MISSING_ELIF files exist)

For files that have `.rebase/` rules but no `elif` entry in `resolve_conflicts()`, add the entry following the existing patterns.

After any `rebase.sh` edit, verify it stays executable (`100755`) — see the exec-bit rule in *Shell Portability* (`AGENTS.md`); `git diff --summary` must show no `mode change` for `rebase.sh`.

### Step 6: Validate existing rules against the NEW upstream

Run the `validate-rebase-rules` skill (read `.agents/skills/validate-rebase-rules/SKILL.md`). This produces `rebase-rules-validation.md`.

Key point: the validation now runs against the **new** `CURRENT_UPSTREAM_VERSION`, so it will catch all `from` values that changed between the old and new upstream.

### Step 7: Fix stale rules

If the validation report has ERROR-level items, run the `fix-rebase-rules` skill (read `.agents/skills/fix-rebase-rules/SKILL.md`).

Common issues:
- **Stale `from` values** — upstream changed the code that `from` was matching. The fix skill updates `from` to match the new upstream and `by` to produce the current che-code result.
- **Missing rules** — the "Uncovered Che-specific Changes" section lists code that would be lost. Create new rules for these.

If a fix fails for a file: same logic as Step 4 — if the file conflicts in the rebase, stop; if not, log as ERROR and continue.

### Step 8: Re-validate and test the fixed rules

After fixing stale rules, **always re-run full validation** to confirm no rules were broken:

1. **Re-validate all `from` values** against the new upstream (quick check — iterate all rule files, verify each `from` is found in the corresponding upstream file). This catches typos, missed fixes, or side-effects of multi-rule files where fixing one rule may invalidate another.

2. **Verify elif integrity** — every `if`/`elif` entry in the `resolve_conflicts()` chain must have its rule file(s) on disk, matched to the handler the entry calls:
   - replace-family handlers (`apply_changes`, `apply_changes_multi_line`, and the custom handlers — the current custom ones read a replace rule on top of their inline edits) → a `.rebase/replace/<path>.json` file;
   - package handlers (`apply_package_changes_by_path`, `apply_code_package_changes`, `apply_code_product_changes`, `apply_github_auth_package_changes`) → at least one of `.rebase/override/<path>` or `.rebase/add/<path>` (for `code/product.json`, `.rebase/add/code/product.builtInExtensions.json` also counts).

   Every handler first resets the file to upstream (`git checkout --theirs`) and re-applies the Che change from the rule files, so an entry without its rule file silently resolves the conflict to pure upstream content — byte-identical to a clean merge, invisible to any post-rebase scan. Flag orphan entries (e.g. from reverted features where the elif was left behind).

3. **Run rule tests** (optional, provides deeper validation):

```bash
bash .agents/skills/test-rebase-rules/run-all-tests.sh
```

All tests must pass (or show only cosmetic warnings) before proceeding. If a test fails, re-fix the rule and re-test (retry loop). If repeated attempts fail, apply the same conflict/no-conflict logic from Steps 4 and 7.

**Important:** Do NOT skip step 1 — it is a fast (< 5s) sanity check that catches the most common post-fix regressions. The full test suite (step 3) is slower and may show expected differences when comparing against the current working tree (which is still based on the previous upstream).

**Commit (conditional, covers Steps 5-8):** "Fix and update rebase rules"

### Step 9: Update extension versions from submodules

There are 3 extensions mentioned in the `builtInExtensions` field of `git show upstream-code/<target-version>:product.json` that are no longer pre-built. We now build them ourselves. They are `ms-vscode.js-debug-companion` (at `code/extensions/js-debug-companion/`), `ms-vscode.js-debug` (at `code/extensions/js-debug`), `ms-vscode.vscode-js-profile-table` (at `code/extensions/js-profile-visualizer`). Ensure the corresponding submodules under `code/extensions/` are initialized by running `git submodule update --init --recursive`. Also run `git submodule foreach 'git reset --hard; git clean -fd'` in case the submodules were already initialized and have working tree changes. Each list element of `builtInExtensions` should mention the target `version` of the extension as well as the `repository`. Use `git ls-remote --tags <repository> | grep -F <version>` to derive the `commit` the submodule should point to. Enter each of these submodules under `extensions/` and call `git checkout <commit>`. After performing this for each extension (and exiting the submodules) if `git status` indicates no changes to the submodules, then the extensions were unchanged and no commit is necessary.

If any submodule references were changed, we must perform the following validation. We carry a set of patch files ( `code/build/extension-build-scripts/<module>.patch`), to be applied to the extension submodules to help the build process. For validation, we can confirm they still apply successfully by runing `node build/apply-extension-patches.js` from the `code/` folder (patches have relative paths). The output should indicate that "Patch applied successfully" for each of the patches. If the output indicates any of the patches `FAILED` to apply, a simple attempt can be made to manually apply the failing patch change to the corresponding file of the submodule and then regenerate the patch segment. To undo the changes of the patching script, run `git submodule foreach 'git reset --hard; git clean -fd'`.

**Commit (conditional):** "Update submodule extension versions"

## Phase 2 — Rebase

### Step 10: Run the rebase

**Pre-flight check:** Before running `rebase.sh`, verify the working tree is clean:

```bash
git status --short | wc -l   # must be 0
```

If there are modifications or "unmerged paths" (from a previous failed run), clear the state in this order:

```bash
git merge --abort                  # if merge in progress
find code -name '*.bak'            # debris left by failed rule applications (delete selectively — see below)
git status --short                 # must now show only your own work
```

The `.bak` line is a list, not a delete. The replace handlers back up each file they rework (`sed -i.bak` in `apply_replace`, `cp <file> <file>.bak` in the perl handlers) and remove the backup on success, so a failed run can leave `<file>.bak` debris — but `.bak` is neither gitignored nor reserved by the repo, so your own backup under `code/` looks exactly the same. Delete only the debris: a backup the failed run created sits next to a path named in its `⚙️ reworking <path>...` log lines — `rm` those `<path>.bak` files and nothing else. Any remaining `.bak` is not rebase debris: leave it in place and tell the user, who decides where it goes — it cannot stay in the tree either, since the pre-flight check requires an empty `git status`.

`rebase.sh` performs a `git merge` internally (subtree merge) and never aborts it itself: any failure after the merge starts (a rule application error, a missing rule, an `npm install` failure) exits while the merge is still in progress, with upstream changes staged/unmerged under `code/`. The next `rebase.sh` run will immediately fail with `fatal: working tree has modifications. Cannot add.` — you must abort the stale merge before retrying.

The abort restores every `code/` file the merge touched but **keeps unstaged edits and new files outside `code/`** — a rule fix made after the failed run survives it. `git stash` and `git commit` cannot run with unmerged paths, so the abort has to come first; commit what remains afterwards, then re-check. Never clean up with `git checkout -- .` — after the abort, what remains modified is your uncommitted work, and it destroys exactly that.

**Switch to the required Node.js version:** `rebase.sh` runs `npm install` internally to regenerate lock files. It must use the same Node.js (and npm) version that upstream uses, otherwise lock files will be regenerated in a different format (e.g. npm 10 vs npm 11) and require a separate fixup commit later.

At this point the working tree still holds the **previous** version's `code/.nvmrc` — the new one lands in the tree only after the merge that `rebase.sh` itself performs. Read the target version from the ref fetched in Step 2 instead:

```bash
nvm install $(git show upstream-code/<target-version>:.nvmrc)
nvm use $(git show upstream-code/<target-version>:.nvmrc)
```

The required version often changes during large version jumps (e.g. v22 → v24 between 1.116 and 1.128).

**Run:**

```bash
bash rebase.sh
```

**Expected outcomes:**

| Outcome | Action |
|---------|--------|
| `rebase operation done successfully` | No conflicts. Skip to Phase 3. |
| `rebase successful after conflict solving` | All conflicts auto-resolved by `resolve_conflicts()`. Skip to Phase 3. |
| Script aborts with an error | See Step 10. |

### Step 11: Handle remaining conflicts (if any)

If `rebase.sh` failed, try to fix automatically. If the fix succeeds, it becomes a commit. If not, document in `.rebase/<ver>/rebase-errors.md` and continue.

A failed run leaves the merge in progress (Step 9), so a fix that requires re-running `rebase.sh` must follow this order: **apply the fix → `git merge --abort` → commit the fix → re-run `bash rebase.sh`**. The abort clears the stale merge but keeps the fix (unstaged edits and new files outside `code/` survive it), and committing before the re-run means the fix cannot be lost if the next run fails elsewhere. Do not stage the fix before the abort — staged changes do not survive it.

**a) Replace rule failed (`Unable to perform the replace`):**
A rule's `from` value didn't match the file content. This should not happen if Phase 1 was done correctly. Fix the specific rule and re-run `rebase.sh`.

**b) Unknown file conflict — che-specific changes without rule:**
The smart fallback in `resolve_conflicts()` detects che-specific changes by comparing against the previous upstream. If found, it aborts with a message to run `pre-rebase.sh`. Create the missing rule (using `fix-rebase-rules` skill) and re-run `rebase.sh`.

**c) npm install failure during package-lock resolution:**
Network issues or incompatible dependencies. Try to fix by adjusting dependency pins or re-running. If unfixable, document in `.rebase/<ver>/rebase-errors.md`.

**d) npm EOVERRIDE — override conflicts with direct dependency:**
npm requires that overrides must not conflict with direct dependencies. Two scenarios:

1. **Upstream surpassed our CVE pin** (e.g. our override `tar@^7.5.11` but upstream now has direct dep `tar@^7.5.16`): **Remove the override** from `.rebase/add/`. The CVE is already fixed by upstream's higher version. This is the most common case during large version jumps.

2. **Our CVE pin is higher than upstream** (e.g. our override `ws@^8.21.0` but upstream direct dep `ws@^8.19.0`): Add the override version to `.rebase/override/` for the same dependency section so it replaces upstream's lower version.

**Detection:** The dependency audit (Step 3b) should catch these BEFORE rebase. If EOVERRIDE still occurs, it means the audit missed something — fix and update the audit logic.

**e) Silent exit due to `set -e` and deleted files:**
`rebase.sh` uses `set -e` — any failing command kills the script silently. Common triggers:
- `git checkout --theirs` on a file deleted in upstream (no "theirs" version exists)
- `git add` on a file that was `git rm`'d in a previous step

If the script exits silently (exit code 1, no error message), run with `bash -x rebase.sh` to see the exact failing command. Then fix `rebase.sh` to handle the edge case.

**Commit (conditional):** "Fix rebase errors" (with report sub-item if unfixed errors remain)

### Step 12: Verify no remaining conflicts

```bash
git diff --name-only --diff-filter=U
```

Should return empty. If not, resolve manually and continue the merge:

```bash
GIT_EDITOR=: git merge --continue
```

### Step 13: Post-rebase verification (detect auto-resolution errors)

Run immediately after conflicts are resolved. This detects files that `git subtree merge` silently auto-resolved incorrectly — files that:
- Changed between `PREVIOUS_UPSTREAM_VERSION` and `CURRENT_UPSTREAM_VERSION`
- Have NO rebase rules (no `.rebase/replace/`, `.rebase/add/`, `.rebase/override/`, no `elif` in `rebase.sh`)
- Are NOT `package-lock.json` files
- Currently differ from the upstream content

The report also lists **files kept after an upstream deletion** — files upstream deleted between the two versions that are still present locally. Each needs an explicit delete-or-keep decision (see below). It also lists **files missing after an upstream change** — files upstream changed (including newly added) that are absent from the working tree; each needs an explicit restore-or-exclude decision (see below).

**Run:**

```bash
bash post-rebase.sh
```

This generates `.rebase/<ver>/post-rebase-report.md` listing all mismatched files with diffs, plus the paths of any files kept after an upstream deletion or missing after an upstream change.

**Classification algorithm — for each detected mismatch:**

1. Find the commit that introduced the Che-specific difference:
   ```bash
   git log --oneline --all -- <file> | head -10
   ```
2. Examine the commit message and context:
   - If the commit has a clear Che-specific intent (e.g. "fix: disable telemetry", "add che extensions to build", explicit PR with Che purpose) → **Action: create rebase rule**
   - If the commit is a merge/rebase commit with no explicit Che intent, or the change is a leftover from a workaround that's no longer needed → **Action: align with upstream**

3. Apply the decision:
   - **Align with upstream:** overwrite the file with upstream content:
     ```bash
     git show upstream-code/<target-version>:<path-without-code-prefix> > <file>
     ```
   - **Create rebase rule:** follow the `add-rebase-rules` skill (read `.agents/skills/add-rebase-rules/SKILL.md`), passing the source commit found in step 1 — it creates the rule kind matching the file (classified by its Rule kinds reference) and the `elif` routing. Test with `run-all-tests.sh`.

   Once every mismatch is classified, the remaining align-with-upstream fixes can be applied in one pass: `bash post-rebase.sh --apply`. Run it only after the rules for rule-classified files are in place — rule-covered files are excluded from the scan automatically, so only the align decisions get applied.

**Files kept after an upstream deletion** (the report's "Kept After Upstream Deletion" section lists their paths) — same `git log` investigation. First check whether the "deletion" was actually a **move** — upstream reorganizations regularly relocate files rather than remove them. Search the current upstream tree for the file's basename (compare literally — a basename containing regex metacharacters, e.g. `foo[1].ts`, would not match itself under `grep -E`):

```bash
git ls-tree -r upstream-code/<target-version> --name-only | while IFS= read -r p; do
  [[ "${p##*/}" == "<basename>" ]] && echo "$p"
done
```

If the content lives at a new path, follow the move instead of deleting or keeping: delete the stale local copy, re-apply the Che change to the new upstream path (it is preserved in the kept copy, or the merge already carried it there), and move the rule to the new path (`.rebase/` rule file + `elif`/handler routing — see the `fix-rebase-rules` skill's "Handle upstream file rename or removal" step).

For a true deletion, one of two decisions:

- **Delete (align with upstream):** the local change is obsolete → `git rm <file>`
- **Keep (intentional):** leave the file and record a `keep` decision in the Decisions table. A kept file survives future rebases on its own — the merge base never contains it, so it behaves like any other Che-added file

If the file had a rebase rule (`.rebase/replace/`, `.rebase/add/`, `.rebase/override/`, or an `elif` entry in `rebase.sh`), remove that rule as part of the decision — it targets an upstream file that no longer exists, and validation will keep flagging it as stale.

`bash post-rebase.sh --apply` never deletes these files — deletion is a per-file decision, not a bulk operation.

**Files missing after an upstream change** (the report's "Missing After Upstream Change" section lists their paths) — same `git log` investigation. An empty history on the path means the merge failed to bring the file in; a local deletion commit means Che removed it on purpose. One of two decisions:

- **Restore (align with upstream):** the file should exist — write the upstream content back:
  ```bash
  git show upstream-code/<target-version>:<path-without-code-prefix> > code/<path-without-code-prefix>
  ```
- **Exclude (intentional):** Che deleted the file on purpose — record an `exclude` decision in the Decisions table. Files removed by a single commit can be recorded as one glob row (e.g. `code/extensions/copilot/test/simulation/cache/layers/*.sqlite`, the unused Copilot LFS simulation cache removed by [9cc5d4c7e25](https://github.com/che-incubator/che-code/commit/9cc5d4c7e25)).

`bash post-rebase.sh --apply` never restores these files — restoring is a per-file decision, not a bulk operation.

**After all mismatches are processed:**

1. Re-run `bash post-rebase.sh` to confirm 0 mismatches remain, the kept-after-deletion list contains only files already recorded as keep decisions, and the missing-after-change list contains only files already recorded as exclude decisions
2. Commit "align with upstream" fixes in one commit: "Fix auto-resolution errors: align N files with upstream"
3. Commit new rebase rules individually (one commit per rule)

**Final report format:**

Update `.rebase/<ver>/post-rebase-report.md` to include a decisions table:

```markdown
## Decisions

| File | Decision | Reason | Source commit | Fix commit |
|------|----------|--------|---------------|------------|
| `code/path/file.ts` | align with upstream | merge commit leftover, no PR | abc1234 | def5678 |
| `code/path/other.ts` | create rule | "fix: disable telemetry" (che#21122) | 31e901d | 17a4e94 |
| `code/path/legacy.ts` | keep | upstream deleted it, still needed by che-remote (che#21150) | 9f2c8b1 | — |
| `code/extensions/copilot/test/simulation/cache/layers/*.sqlite` | exclude | unused Copilot LFS simulation cache, removed intentionally | 9cc5d4c7e25 | — |
```

The "Source commit" links to the commit that introduced the Che difference.
The "Fix commit" links to the commit that resolved the mismatch (for keep and exclude decisions there is no fix commit — the file is left as-is, so the cell holds `—`).

This report serves as a self-contained audit trail — the reviewer can quickly verify each decision by checking the linked commits.

## Phase 3 — Verify

### Step 14: Build check

Verify that the correct Node.js version (from Step 9) is still active — `node --version` must match `code/.nvmrc`. Upstream's `preinstall.ts` enforces this and `npm install` will fail immediately otherwise.

**Compilation check — three commands, one per layer where Che changes live:**

```bash
cd code
npm install
npm run typecheck-client          # src/: core + Che modifications in core (~5 s)
npm run gulp compile-extensions   # all extensions incl. che-*, against the current src/vscode-dts/vscode.d.ts (~10 s)
(cd build && npm run typecheck)   # build/ scripts — Che has .rebase rules on build/*.ts (~1 s)
```

This is upstream's own validation set (see "Validating TypeScript changes" in `code/.github/copilot-instructions.md`) — any failure is reproducible with a command upstream recognizes. (`code/.claude/CLAUDE.md` is just a gitignored symlink to that file, created by `npm postinstall` in `code/build/npm/postinstall.ts` — it is absent on a fresh clone and on GitHub, so always reference the tracked `.github/copilot-instructions.md`.) Run in this order (fastest first); all three must exit 0. Together they take ~15-20 s. Errors come with exact positions (`file(line,col): error TSxxxx`); typical post-rebase breakage: upstream removed a type/file or renamed a method that Che code references (TS2307/TS2339).

Notes:
- `compile-extensions` compiles every extension **with emit** into its `out/`, cleaning `out/` first. The parallel task aborts on the first error, so a failed run leaves `out/` half-cleaned — fix the reported errors and re-run. A green run also refreshes the local dev artifacts used by `npm run server`.
- Do NOT use `npm run gulp compile-build-without-mangling` — dead upstream since the 1.128 build-system change (referenced nowhere), and its declaration-emit stage produces false TS2742 errors in vanilla upstream files that look like Che regressions.
- Do NOT use `npm run build` / `vscode-reh-web-linux-x64` — still the old tsb pipeline, hits the same TS2742 locally; the product build is the Docker pipeline, not a compile check.
- Do NOT use `npm run compile` — forbidden by upstream's agent instructions.

**CRITICAL — Do NOT edit vanilla VS Code files.** If a compilation error occurs in a file that is NOT Che-specific (i.e. it exists identically in upstream VS Code), do NOT fix it by modifying that file. Upstream VS Code compiles successfully, so the error indicates a deeper root cause — typically a Che-specific dependency version pin (in `.rebase/add/` or `.rebase/override/`) that conflicts with what upstream expects, or a Che rebase rule that incorrectly strips a needed import/type. Investigate why the error occurs only in our build before changing any code.

If errors are found:
- For files with rebase rules or che-specific logic: attempt to fix, create a commit
- If fix fails or file is vanilla upstream: write `.rebase/<ver>/compilation-errors.md` with affected files, whether a rebase rule exists, and error messages
- **Do NOT block** — continue to PR creation regardless

**Commit (conditional):** "Fix compilation errors" (with report sub-item if unfixed errors remain)

### Step 15: Run tests (optional but recommended)

```bash
cd code
npm run test-node
```

### Step 16: Run rebase rule tests against the final state

```bash
bash .agents/skills/test-rebase-rules/run-all-tests.sh
```

This verifies that the rules still produce the correct output against the now-current upstream. All tests should pass.

### Step 17: Update Dockerfile images to match Node.js version

The Dockerfiles in `build/dockerfiles/` use base images that bundle Node.js. After a rebase that changes the required Node.js version (check `code/remote/.npmrc` → `target` field and `code/.nvmrc`), the images must be updated to match.

**Why this matters:** The build copies `node` binary from the image and caches it at the path matching the `.npmrc` target version. A major version mismatch (e.g. nodejs-22 image but target 24.17.0) will cause the shipped binary to have incorrect ABI/API surface.

**How to find the required Node.js version:**

```bash
grep target code/remote/.npmrc | cut -d '=' -f 2 | tr -d '"'
# e.g. "24.17.0" → major version is 24
```

**How to find the latest image tags:**

Use `skopeo` (must be installed locally) to query the registries:

```bash
# UBI9 full image
skopeo list-tags docker://registry.access.redhat.com/ubi9/nodejs-<MAJOR> \
  | python3 -c "import json,sys; data=json.load(sys.stdin); tags=[t for t in data['Tags'] if not t.startswith('sha256')]; tags.sort(); print('\n'.join(tags))" \
  | grep -v source | tail -5

# UBI8 full image
skopeo list-tags docker://registry.access.redhat.com/ubi8/nodejs-<MAJOR> \
  | python3 -c "import json,sys; data=json.load(sys.stdin); tags=[t for t in data['Tags'] if not t.startswith('sha256')]; tags.sort(); print('\n'.join(tags))" \
  | grep -v source | tail -5

# UBI9 minimal image
skopeo list-tags docker://registry.access.redhat.com/ubi9/nodejs-<MAJOR>-minimal \
  | python3 -c "import json,sys; data=json.load(sys.stdin); tags=[t for t in data['Tags'] if not t.startswith('sha256')]; tags.sort(); print('\n'.join(tags))" \
  | grep -v source | tail -5

# Docker Hub Alpine image
skopeo list-tags docker://docker.io/library/node \
  | python3 -c "import json,sys; data=json.load(sys.stdin); tags=[t for t in data['Tags'] if t.startswith('<MAJOR>.') and 'alpine' in t]; tags.sort(); print('\n'.join(tags[-10:]))"
```

Pick the latest non-source tag for each image. For Red Hat images, prefer tags with the highest build number (e.g. `9.8-1784075995` > `9.8-1783399045`). For Alpine, follow the existing pattern: `<major>-alpine<alpine_version>` (e.g. `24-alpine3.24`).

**Verify the Node.js and npm versions inside each candidate image before updating its Dockerfile:**

```bash
podman run --rm <candidate-image> sh -c "node --version && npm --version"
```

The build runs `npm install` inside the container, and upstream's `preinstall.ts` checks both tools: it requires the same Node.js major and at least the minor/patch from `code/.nvmrc`, and rejects npm majors >= 12 (parsed from `npm_config_user_agent`). Registry images are rebuilt on their own schedule, so the newest tag is not guaranteed to be new enough.

**Always update to the newest available tag regardless** — it is the best available base, and keeping an older image is never better: the Dockerfile's current lines match the **previous** `code/.nvmrc`, so if the newest tag lags the new target, the old image lags at least as much and `npm install` fails either way. Updating cannot make the build state worse — only closer to the target. If the checked Node.js version lags `code/.nvmrc`, or the image's npm is >= 12, do not stop: update anyway and record the gap in `.rebase/<ver>/rebase-errors.md` — a lagging Node resolves when the registry rebuilds the image (the follow-up is a tag bump); a too-new npm resolves when upstream's `preinstall.ts` starts accepting it. The check exists to produce that report entry — it turns a late, confusing Docker build failure into a documented known issue for the reviewer.

**Files to update (5 Dockerfiles):**

| File | Image pattern | Example |
|------|--------------|---------|
| `build/dockerfiles/linux-musl.Dockerfile` | `docker.io/node:<MAJOR>-alpine<VER>` | `node:24-alpine3.24` |
| `build/dockerfiles/linux-libc-ubi8.Dockerfile` | `registry.access.redhat.com/ubi8/nodejs-<MAJOR>:<tag>` | `ubi8/nodejs-24:1-1784092369` |
| `build/dockerfiles/linux-libc-ubi9.Dockerfile` | `registry.access.redhat.com/ubi9/nodejs-<MAJOR>:<tag>` | `ubi9/nodejs-24:9.8-1784075995` |
| `build/dockerfiles/assembly.sshd.Dockerfile` | `registry.access.redhat.com/ubi9/nodejs-<MAJOR>-minimal:<tag>` | `ubi9/nodejs-24-minimal:9.8-1783399045` |
| `build/dockerfiles/dev.Dockerfile` | `ENV NODEJS_VERSION=<full-version>` | `NODEJS_VERSION=24.17.0` |

**Additional checks:**
- Update the comment above each `FROM` line (e.g. `# https://registry.access.redhat.com/ubi9/nodejs-24`)
- In `dev.Dockerfile`: if Node.js major version changed, check if the global `npm` install is still needed (Node.js 24+ ships with npm 11 natively — remove explicit npm global install if present)
- The `CXXFLAGS='-DNODE_API_EXPERIMENTAL_NOGC_ENV_OPT_OUT'` in `linux-musl.Dockerfile` is for Node-API experimental features — keep it regardless of Node.js version

**Commit:** "Update Dockerfile images to Node.js <MAJOR>" — containing all 5 Dockerfile changes.

## Phase 4 — Create Pull Request

**MANDATORY: Re-read this entire Phase 4 section NOW before executing any step.** Do NOT compose the PR title or body from memory — follow the template below literally, substituting only the placeholder values. This phase has a strict format that must be followed exactly.

### Step 18: Create Pull Request

1. Read `.agents/skills/rebase/rebase-config.yaml` for `target_remote` and testing config
2. Read `code/package.json` to get the `version` field (e.g. `1.120.0`)
3. Collect all commit hashes created during this rebase (from `git log`)
4. Push the branch to the target remote:
   ```bash
   git push -u target HEAD
   ```
5. Create the draft PR with a minimal body:
   ```bash
   gh pr create --draft --repo <target_remote> --base main \
     --title "Alignment with <version> version of VS Code" \
     --body "Initial PR creation — updating body with details..."
   ```
6. Extract PR number from the returned URL
7. Build the full PR body (see template below) with commit hashes and test table containing the PR number
8. Update the PR:
   ```bash
   gh pr edit <PR_NUMBER> --body "<full body>"
   ```

### PR title

`Alignment with <version> version of VS Code` where `<version>` comes from `code/package.json` `version` field (e.g. `1.120.0`).

### PR body template

Build the body using the `.github/PULL_REQUEST_TEMPLATE.md` structure. All commits get a checkbox. Conditional commits only appear if created. Reports are nested sub-items.

**Formatting rules for commit hashes:**
- If a step has exactly ONE commit: put the hash inline (e.g. `- [x] Rebase against upstream: b2569ad`)
- If a step has MULTIPLE commits: list each as a sub-item with commit message and hash:
  ```
  - [x] Fix and update rebase rules:
      - Fix 9 stale rebase rules for upstream 1.128: 4514fb4
      - Remove stale elif for chatSetupController.ts: 5a191ad
  ```
- Steps that were not performed (no commit created) are omitted entirely
- Additional steps not in the standard list (e.g. "Revert superseded CVE fix", "Regenerate lock files") are added as separate checklist items in chronological order among the standard steps

```markdown
### What does this PR do?

- [x] Alignment with <version> version of VS Code: https://github.com/microsoft/vscode/tree/release/<branch-ver>
- [x] Update upstream version references: <commit-hash>
- [x] Pre-rebase conflict analysis: <commit-hash>
    - [Pre-rebase-report](https://github.com/che-incubator/che-code/blob/<branch-name>/.rebase/<ver>/pre-rebase-report.md)
- [x] Audit and update dependency pins (CVE fixes): <commit-hash>
    - [Dependency-audit-report](https://github.com/che-incubator/che-code/blob/<branch-name>/.rebase/<ver>/dependency-audit.md)
- [x] Create rebase rules for uncovered files: <commit-hash>
- [x] Fix and update rebase rules: <commit-hash>
- [x] Rebase against upstream: <commit-hash>
- [x] Fix rebase errors: <commit-hash>
    - [Rebase-errors-report](https://github.com/che-incubator/che-code/blob/<branch-name>/.rebase/<ver>/rebase-errors.md)
- [x] Fix compilation errors: <commit-hash>
    - [Compilation-errors-report](https://github.com/che-incubator/che-code/blob/<branch-name>/.rebase/<ver>/compilation-errors.md)
- [x] Update artifacts lock: <commit-hash>
- [x] Update Dockerfile images to Node.js <MAJOR>: <commit-hash>
- [x] Post-rebase verification: <commit-hash>
    - [Post-rebase-report](https://github.com/che-incubator/che-code/blob/<branch-name>/.rebase/<ver>/post-rebase-report.md)

### What issues does this PR fix?

<issue-reference or empty>

### How to test this PR?

Test starting a workspace and basic functionality for the following images

<test-table generated from rebase-config.yaml>

### Does this PR contain changes that override default upstream Code-OSS behavior?
- [x] the PR contains changes in the [code](https://github.com/che-incubator/che-code/tree/main/code) folder (you can skip it if your changes are placed in a che extension )
- [ ] the corresponding items were added to the [CHANGELOG.md](https://github.com/che-incubator/che-code/blob/main/.rebase/CHANGELOG.md) file
- [x] rules for automatic `git rebase` were added to the [.rebase](https://github.com/che-incubator/che-code/tree/main/.rebase) folder
```

### Test table generation

Read `.agents/skills/rebase/rebase-config.yaml` to build the test table. For each image group:

1. Add a row with the group label in bold (e.g. `**udi**`) — no link
2. For each image entry, generate a workspace link:
   ```
   <instance_url>/#<sample_repo>?new&image=<image-name>&editor-image=<editor_image_base>:pr-<PR_NUMBER>-amd64
   ```

Example row:
```
| quay.io/devfile/universal-developer-image:ubi8-latest | | [click here](<url>) |
```

### Post-creation verification checklist

After creating and updating the PR, verify ALL of the following. If any check fails, fix the PR body immediately with `gh pr edit`:

- [ ] Title matches format: `Alignment with <version> version of VS Code` (version from `code/package.json`, e.g. `1.128.0`)
- [ ] PR is created as **draft** (`--draft` flag)
- [ ] "What does this PR do?" section contains **every step with its commit hash** (not a free-form description)
- [ ] Each conditional step (Fix rebase errors, Fix compilation errors) is included ONLY if that commit was created
- [ ] Report links use **absolute URLs** (not relative paths) pointing to the PR branch: `https://github.com/che-incubator/che-code/blob/<branch-name>/.rebase/<ver>/...` — relative paths resolve against the base branch (`main`) where these files don't exist
- [ ] Test table uses the exact `editor_image_base` from `rebase-config.yaml` with `:pr-<PR_NUMBER>-amd64` suffix
- [ ] Test table has columns: `| Image | Status | Link |`
- [ ] No extra sections added beyond the template (no "Notable changes", no "Summary", etc.)

## Stop Point Policy

The process should never fully stop. All issues are either auto-fixed (with a commit) or documented in a report for the user to address in follow-up commits.

- **Phase 1:** mostly auto-handled. Only stops if a fix truly can't be created AND the file conflicts in the rebase. Non-conflicting failures are logged as ERRORs in reports.
- **Phase 2:** try to fix npm install / EOVERRIDE errors automatically. If not possible, create `.rebase/<ver>/rebase-errors.md` and continue to PR creation.
- **Phase 3:** compilation errors do not stop the process. Create a fix commit if possible, otherwise create `.rebase/<ver>/compilation-errors.md` and continue to PR creation.

## Pre-rebase integrity checks

### Stale elif entries (reverted changes with orphaned routing)

Before running `rebase.sh`, verify that every `elif` entry in `rebase.sh` has its rule file(s) on disk (the elif-integrity check from Step 8) AND that the Che-specific change actually exists in the working tree. A common failure mode:

1. A Che-specific change is committed → an `elif` entry + replace rule is added
2. The change is later **reverted** (e.g. feature removed)
3. The replace rule file is deleted (or never created), but the `elif` entry in `rebase.sh` is forgotten

**Detection:** For each `elif` entry that calls a replace-consuming handler (`apply_changes`, `apply_changes_multi_line`, or a custom handler that reads `.rebase/replace/<file>.json`):
- Check if `.rebase/replace/<file>.json` exists → if not, it's an orphan
- If the rule file exists, check if the `by` content is actually different from what upstream provides → if the file in the working tree matches the previous upstream exactly (no Che-specific diff), the elif is stale

**Fix:** Remove the stale `elif` entry from `rebase.sh`. The file will then fall through to the smart fallback (else branch) which safely takes the upstream version.

**Automation opportunity:** Add a pre-rebase check that iterates all elif entries and verifies the corresponding rule file exists. Flag entries without rules as errors.

## Troubleshooting

### Rules keep failing after fixes

If many rules fail, it may be more efficient to:
1. Take the upstream version of the file (`git checkout --theirs <file>`)
2. Look at the che-code diff from the previous release
3. Manually re-apply the che-specific changes
4. Update the rule to match the new upstream

### Files with custom handlers in rebase.sh

Some files have special handler functions in `rebase.sh` with inline logic beyond `.rebase/` rules. These may need code updates when upstream changes the target code:
- `apply_code_package_changes` — code/package.json (override + add)
- `apply_code_product_changes` — product.json (jq merge + builtInExtensions append + key reorder)
- `apply_github_auth_package_changes` — removes `.contributes` key
- `apply_code_vs_extensions_contribution_changes` — sed + inline perl for CommandPalette when clause
- `apply_code_vs_workbench_contrib_remote_browser_remote_changes` — sed + inline perl for cheDisconnectionHandler

### Large version jumps (>4 releases)

Jumping many releases at once (e.g. 1.108 → 1.120) will likely produce many stale rules. Consider:
1. Breaking it into smaller incremental rebases
2. Or accepting that Phase 1 will take longer to fix all rules

### Superseded CVE fixes (revert before rebase)

When `pre-rebase.sh` reports a file as NEEDS_RULE but the che-specific change is a **version bump or vendored library update** (typically a CVE fix), check if upstream already has an equal or newer version at the target release:

```bash
git show upstream-code/<target-version>:<path-without-code-prefix> | head -1
```

**If upstream has a newer version:** the che-specific fix is obsolete. Instead of creating a rebase rule:

1. Find the original PR that introduced the fix: `git log --oneline -- <file>`
2. Revert the merge commit: `git revert -m 1 <merge-commit-sha> --no-edit`
3. If there are conflicts (common when later PRs touched the same files), resolve them:
   - For the reverted file: take the pre-PR state
   - For unrelated changes in the same file (from later PRs): keep them
4. **Verify** each reverted change against the new upstream to confirm it's truly superseded
5. Also check and remove associated rebase rules (`.rebase/override/`, `.rebase/replace/`, elif entries in `rebase.sh`)

**Why revert instead of manual removal:**
- Atomic — doesn't miss any file changed by the original PR
- Auditable — clear `git log` history showing what was reverted and why
- Less error-prone — manual removal risks missing CHANGELOG entries, package-lock changes, etc.

**Trade-off:** `git revert` may produce conflicts if other PRs modified the same files after the CVE fix. These conflicts are usually straightforward to resolve (keep changes from later PRs, only revert the CVE-specific lines).

**Real example (1.116 → 1.128):** PR #705 bumped vendored DOMPurify from 3.2.7 to 3.4.2 for CVE-2026-41240. Upstream 1.128 already has DOMPurify 3.4.8. The revert removed: 2 override rules, 1 replace rule, 2 handler functions + 3 elif entries in rebase.sh, 5 code files restored, 1 CHANGELOG entry.

### Accidental changes from previous rebases (no PR, no rule)

Sometimes `pre-rebase.sh` reports NEEDS_RULE for a file where the "che-specific change" was actually introduced **accidentally during a previous rebase** — not via a deliberate PR. Signs:

1. `git log --oneline -- <file>` shows only rebase commits, no feature PR
2. `git blame` points to a rebase commit for the changed lines
3. The change looks like a debugging aid or manual conflict resolution leftover
4. There is no rebase rule for this file

**How to verify:**
```bash
# Check the file BEFORE the rebase that introduced the change
git show <parent-of-rebase-commit>:<file>
# If it matches the previous upstream — the change was introduced during that rebase
```

**Action:** Restore the file to match the current PREVIOUS_UPSTREAM_VERSION. During rebase, the smart fallback will detect no che-specific changes and take upstream automatically.

```bash
git show upstream-code/PREVIOUS_UPSTREAM_VERSION:<path-without-code-prefix> > <code-path>
```

**Real example (1.116 → 1.128):** `authenticationService.ts` had a try/catch wrapper added during the rebase to 1.108 (no PR, no rule). Upstream 1.128 completely rewrote the method with better error handling. Restoring to upstream 1.116 lets the smart fallback take upstream 1.128 cleanly.

### Upstream-superseded changes detection (automation gap)

`pre-rebase.sh` currently compares che-code files against `PREVIOUS_UPSTREAM_VERSION` to detect che-specific changes. It does NOT compare against the TARGET upstream. This means it may report NEEDS_RULE for files where our change is already superseded by the target upstream.

**Future improvement:** after classifying a file as NEEDS_RULE, also compare our version against the TARGET upstream. If the target upstream has a newer/better version of the same change, reclassify as SUPERSEDED (safe to revert/take upstream).

### New che-specific files or extensions

If a new che-specific extension is added under `code/extensions/che-*`, it does NOT need rebase rules (those directories are not affected by `git checkout --theirs`).

If che-specific code is added to an upstream file, a new rebase rule matching the file's mechanism MUST be created (see the `add-rebase-rules` skill), otherwise the change will be lost on next rebase.

## How `resolve_conflicts()` works (for reference)

The `resolve_conflicts()` function in `rebase.sh` processes conflicts in two passes:

**Pass 1 — All files except package-lock.json:**

Files are processed in the order returned by `git diff --name-only --diff-filter=U` (alphabetical). Package-lock.json files are collected into an array and deferred. Each non-lock file is matched against the `if/elif` chain:

1. **Explicit elif entries** — Most files have a dedicated branch that calls the appropriate handler (`apply_changes`, `apply_changes_multi_line`, `apply_package_changes_by_path`, or a custom function).
2. **Smart fallback (else branch)** — Unknown files are checked for che-specific changes by comparing `HEAD:<file>` against `upstream-code/PREVIOUS_UPSTREAM_VERSION:<path>`. If identical to previous upstream, the file is safe to take from upstream. If different, the script aborts with a message to create a rule.

**Pass 2 — Package-lock.json files (deferred):**

After all package.json and source files are resolved, lock files are processed via `resolve_package_lock()`:

1. `git checkout --theirs` — take upstream lock as base
2. `npm install --ignore-scripts --prefix <dir>` — regenerate to reflect the resolved package.json
3. `git add` — stage the result

This deferred approach ensures that package.json files (which appear after package-lock.json alphabetically) are always resolved before their lock files need regeneration.
