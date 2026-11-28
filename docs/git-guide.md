# Git guide

How changes reach Qaid. This applies to people and AI agents alike.

## Rules

1. **Never push to `main`.** Every change reaches it through a pull request. There is no `dev` branch.
2. **Branch from the latest `main`, after pulling it.** A feature is `ft/<topic>`, and a fix to a released version is `hotfix/<topic>`.
3. **Name branches `ft/<topic>` or `hotfix/<topic>`.** Topics are short, lowercase and hyphenated.
4. **Commit as yourself**, with your global git identity. Set no repository-level identity.
5. **Credit Claude.** Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
6. **Verify before every pull request:** `npm run verify` must pass. CI runs it on Ubuntu and Windows for every pull request and every merge into `main`; it is kept to two jobs to save CI minutes.
7. **Merging into `main` is a release.** Only the owner, or someone the owner asked, merges into `main` or tags a release.

## Commit message

```text
<1–4 sentences: what this commit does and why, the most important first.>

**Features:**
- <plain-language bullet>

**Fixes:**
- <plain-language bullet>

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

- Include only the sections that have content.
- Each bullet is one plain sentence about what changed for the people who use the plugin.
- No class, function, file or variable names, and no backticks.

## Pull request

**Title:** `Merging <source> into <target>`, for example `Merging ft/qaid into main`.

**Body:** a 1–5 sentence summary of the branch, then the bullets from its commits gathered under **Features:** and **Fixes:**, with duplicates removed.

## Releases

Every merge into `main` is a release. Tags are never moved or deleted.

1. On the branch, as the last commit before merging: `node scripts/release.mjs prepare`. It sets the plugin version to the release time, so Claude Code offers the release as an update.
2. Merge the pull request with a merge commit, never a squash or a rebase. The merge commit's message is the pull request's title and body.
3. On an up-to-date `main`: `node scripts/release.mjs publish --dry-run`, then `node scripts/release.mjs publish`. It tags the merge commit `vYY.MM.DD.HH.MM` in Riyadh time and publishes its GitHub Release with the merge commit's message as the notes.
