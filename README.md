# Publora Changelog Poster

[![CI](https://github.com/publora/publora-action/actions/workflows/ci.yml/badge.svg)](https://github.com/publora/publora-action/actions/workflows/ci.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/publora/publora-action/badge)](https://scorecard.dev/viewer/?uri=github.com/publora/publora-action)

Merge a new entry into `CHANGELOG.md` and get a post about it in [Publora](https://publora.com): a draft
to review, a scheduled post, or an immediate publication on LinkedIn, X, Bluesky, Threads, Mastodon,
Telegram and the other networks connected to your Publora account.

```text
## [1.4.0] - 2026-12-04                        acme-cli 1.4.0
### Added                            ──▶
- Dark mode for the dashboard                  Added:
- `--json` output for every command            • Dark mode for the dashboard
                                               • --json output for every command
```

## Quick start

1. In Publora, connect your social accounts and create an API key (**API** in the sidebar).
   API access is included in Publora plans with the `apiAccess` feature.
2. Find the connection IDs you want to post to:

   ```bash
   curl -s -H "x-publora-key: $PUBLORA_API_KEY" \
     https://api.publora.com/api/v1/platform-connections | jq -r '.connections[].platformId'
   ```

3. Save the key as a repository secret named `PUBLORA_API_KEY`.
4. Add `.github/workflows/publora.yml`:

   ```yaml
   name: Announce changelog

   on:
     push:
       branches: [main]
       paths: [CHANGELOG.md]

   permissions:
     contents: read

   jobs:
     announce:
       runs-on: ubuntu-latest
       steps:
         - uses: publora/publora-action@v1
           with:
             api-key: ${{ secrets.PUBLORA_API_KEY }}
             platforms: linkedin-Tz9W5i6ZYG, twitter-123456789
   ```

The next merge that adds a changelog entry creates a draft in Publora. Edit it there and schedule
it, or switch `mode` once you trust the output. No checkout step is needed: the Action reads the
changelog through the GitHub API.

To check the setup without posting anything, use `platforms: publora-playground` or `dry-run: true`.

## How entries are detected

On `push`, the Action compares the changelog before and after the push and posts only the entries
that appeared.

- An entry is a level-2 heading (`## ...`) and the text up to the next one. Keep a Changelog
  (`## [1.4.0] - 2026-12-04`) and release-please (`## [1.4.0](compare-url) (2026-12-04)`) headings
  are both understood.
- Entries are matched by version, or by the heading text when there is no version. Editing an old
  entry does not post it again.
- `## [Unreleased]` is never posted. Renaming it to a version is what makes the entry new.
- Several new entries are posted oldest first. More than `max-posts` fails the run before anything
  is sent, so a rewritten or imported changelog cannot flood your accounts.
- The first push of a new branch, or the push that adds the changelog file, posts nothing.
- On any other event (`release`, `workflow_dispatch`, `workflow_run`), the latest released entry
  is posted.
- `pull_request` and `pull_request_target` are refused: they would announce unmerged changes.

Each entry is sent with an `Idempotency-Key` derived from the repository, the changelog path and
the entry version. A re-run of the same workflow within 24 hours returns the original post
instead of creating a second one.

## Modes

| `mode` | Result in Publora |
|---|---|
| `draft` (default) | A draft. Nothing is published until someone schedules it. |
| `schedule` | Scheduled for `scheduled-time`. |
| `publish` | Published right away. |

Publora validates each post against each network's rules (length, required media). If a network
rejects the post, the step fails and the job summary shows the API error. Instagram, TikTok and
YouTube require media, so a text-only changelog post can go there only as a draft.

## Inputs

| Input | Default | Description |
|---|---|---|
| `api-key` | required | Publora API key. Pass it from a secret. |
| `platforms` | required | Connection IDs, separated by commas or newlines. `publora-playground` tests without publishing. |
| `changelog` | `CHANGELOG.md` | Path to the changelog, relative to the repository root. |
| `mode` | `draft` | `draft`, `schedule` or `publish`. |
| `scheduled-time` | | ISO 8601 time with a time zone, required for `schedule`. Example: `2027-01-15T09:00:00Z`. |
| `template` | `{{name}} {{version}}\n\n{{body}}` | Post text. See [Template](#template). |
| `max-posts` | `3` | Maximum number of new entries one run may post. |
| `dry-run` | `false` | Print the posts to the log and the job summary without sending them. |
| `github-token` | `${{ github.token }}` | Token used to read the changelog. Needs `contents: read`. |
| `api-url` | `https://api.publora.com` | Publora API base URL. Must be `https`. |

## Outputs

| Output | Description |
|---|---|
| `posts` | JSON array of created posts: `[{"version", "postGroupId", "scheduledTime"}]`. `postGroupId` is `null` for `publora-playground`. |
| `count` | Number of posts created. |

## Template

| Placeholder | Value |
|---|---|
| `{{name}}` | Repository name, e.g. `acme-cli` |
| `{{repository}}` | Owner and name, e.g. `acme/acme-cli` |
| `{{version}}` | Version from the heading, or the heading text when there is none |
| `{{title}}` | Full heading text, e.g. `1.4.0 - 2026-12-04` |
| `{{date}}` | `YYYY-MM-DD` date from the heading, or empty |
| `{{body}}` | Entry text converted for social networks: no markdown, `•` bullets, links reduced to their text |
| `{{url}}` | Link to the changelog file at the pushed commit |

An unknown placeholder fails the run before anything is sent.

Links in a post can change how a network treats it: the X API, for example, charges more for posts
that contain a URL. The default template has no link; add `{{url}}` if you want one.

## Recipes

### Schedule for the next morning

```yaml
- id: when
  run: echo "time=$(date -u -d 'tomorrow 09:00' +%Y-%m-%dT%H:%M:%SZ)" >> "$GITHUB_OUTPUT"
- uses: publora/publora-action@v1
  with:
    api-key: ${{ secrets.PUBLORA_API_KEY }}
    platforms: linkedin-Tz9W5i6ZYG
    mode: schedule
    scheduled-time: ${{ steps.when.outputs.time }}
```

### Different text per network

Use one step per network:

```yaml
- uses: publora/publora-action@v1
  with:
    api-key: ${{ secrets.PUBLORA_API_KEY }}
    platforms: linkedin-Tz9W5i6ZYG
    template: |
      {{name}} {{version}} is out.

      {{body}}

      Full changelog: {{url}}
- uses: publora/publora-action@v1
  with:
    api-key: ${{ secrets.PUBLORA_API_KEY }}
    platforms: twitter-123456789
    template: "{{name}} {{version}} is out"
```

### release-please

Merging the release PR is a regular push that adds the new entry, so the quick-start workflow
works without changes.

A changelog committed by a bot with the default `GITHUB_TOKEN` does not trigger other workflows.
If your release tool commits the changelog directly, let it push with a GitHub App token or a
personal access token, or run this Action as a later step of the same job.

### Use the result

```yaml
- id: publora
  uses: publora/publora-action@v1
  with:
    api-key: ${{ secrets.PUBLORA_API_KEY }}
    platforms: linkedin-Tz9W5i6ZYG
- if: steps.publora.outputs.count != '0'
  run: echo '${{ steps.publora.outputs.posts }}' | jq .
```

## Security

- **Secrets.** The Action receives only your Publora API key. Social network tokens stay in
  Publora. The key is masked in logs and sent only to `api-url` over https.
- **Permissions.** It needs `contents: read` and nothing else. It does not check out or execute
  repository code.
- **Untrusted text.** Changelog text is printed with workflow commands disabled, so a line such as
  `::add-mask::` in a changelog has no effect on the runner.
- **No runtime dependencies.** The bundle in `dist/` uses only Node.js built-ins. CI rebuilds it
  and fails if it differs from the source.
- **Pinning.** For the strongest guarantee, pin the Action to a full commit SHA instead of `@v1`:
  `uses: publora/publora-action@<sha> # v1.0.0`.

Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## Development

Requires [Bun](https://bun.sh) 1.4.

```bash
bun install
bun run all   # typecheck, tests, build dist/index.js
```

`dist/index.js` is committed because GitHub runs it directly. Rebuild it in every change to `src/`.

## License

[MIT](LICENSE)
