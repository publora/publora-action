# Publora Social Posts

[![CI](https://github.com/publora/publora-action/actions/workflows/ci.yml/badge.svg)](https://github.com/publora/publora-action/actions/workflows/ci.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/publora/publora-action/badge)](https://scorecard.dev/viewer/?uri=github.com/publora/publora-action)

Write social posts in your repository, review them in pull requests, and send them to
[Publora](https://publora.com) when they are merged. Publora publishes them to LinkedIn, X, Bluesky,
Threads, Mastodon, Telegram, Facebook and the other networks connected to your account.

```text
social/
  2026-12-10-dark-mode/
    post.md        default text for every network
    linkedin.md    replaces post.md for LinkedIn connections
    x.md           replaces post.md for X connections
```

Merging this folder into `main` creates three posts in Publora: drafts by default, or scheduled or
published right away. Release announcements can also come straight from
[`CHANGELOG.md`](#changelog-source).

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
   name: Social posts

   on:
     push:
       branches: [main]
       paths: ["social/**"]

   permissions:
     contents: read

   jobs:
     publish:
       runs-on: ubuntu-latest
       steps:
         - uses: publora/publora-action@v1
           with:
             api-key: ${{ secrets.PUBLORA_API_KEY }}
             platforms: linkedin-Tz9W5i6ZYG, twitter-123456789
   ```

5. Add `social/<post-name>/post.md` in a pull request and merge it.

The post arrives in Publora as a draft. Review it there and schedule it, or set `mode` once you
trust the flow. No checkout step is needed: the Action reads the repository through the GitHub API.

To check the setup without posting anything, use `platforms: publora-playground` or `dry-run: true`.

## Writing posts

A post is a folder inside `social/` (or the folder set in `path`). Its name is up to you; a date
prefix keeps the folder sorted.

| File | Goes to |
|---|---|
| `post.md` | Every connection in `platforms` without its own file |
| `linkedin.md` | `linkedin-*` connections |
| `x.md` or `twitter.md` | `twitter-*` connections |
| `bluesky.md`, `threads.md`, `mastodon.md`, `telegram.md`, `facebook.md`, ... | Connections whose ID starts with that name |

- The file text is the post, sent as is. Social networks do not render markdown, so write plain text.
- Without `post.md`, only networks with their own file get the post.
- Each distinct text is a separate post in Publora.
- Other files in the folder, such as images, are ignored for now. A `social/README.md` with your
  team's writing rules is ignored too.

A file can set its own mode and time in front matter, overriding the workflow inputs:

```md
---
mode: schedule
scheduled-time: 2027-01-12T09:00:00Z
---
Dark mode is here.
```

`scheduled-time` alone implies `mode: schedule`. Any other key fails the run, so a typo cannot
publish at the wrong time.

### What gets posted

- On `push`, only post folders that did not exist before the push. Fixing a typo in a published
  post does not send it again.
- With the `post` input, that one folder is sent on any event. Use it to resend a post by hand.
- More than `max-posts` new folders fail the run before anything is sent.
- `pull_request` and `pull_request_target` are refused: they would publish unmerged text.

Every text is sent with an `Idempotency-Key` derived from the repository and the file path. A re-run
of the same workflow within 24 hours returns the original post instead of creating a second one.

## Changelog source

With `source: changelog`, the Action posts new entries of a
[Keep a Changelog](https://keepachangelog.com/) file instead.

```yaml
on:
  push:
    branches: [main]
    paths: [CHANGELOG.md]
# ...
      - uses: publora/publora-action@v1
        with:
          api-key: ${{ secrets.PUBLORA_API_KEY }}
          platforms: linkedin-Tz9W5i6ZYG
          source: changelog
```

```text
## [1.4.0] - 2026-12-04                        acme-cli 1.4.0
### Added                            ──▶
- Dark mode for the dashboard                  Added:
- `--json` output for every command            • Dark mode for the dashboard
                                               • --json output for every command
```

- An entry is a level-2 heading and the text up to the next one. Keep a Changelog
  (`## [1.4.0] - 2026-12-04`) and release-please (`## [1.4.0](compare-url) (2026-12-04)`) headings
  are both understood.
- Entries are matched by version, or by heading text when there is no version. Editing an old entry
  does not post it again. `## [Unreleased]` is never posted.
- The push that adds the changelog file, or the first push of a branch, posts nothing.
- On events other than `push`, the latest released entry is posted.

The text comes from `template`:

| Placeholder | Value |
|---|---|
| `{{name}}` | Repository name, e.g. `acme-cli` |
| `{{repository}}` | Owner and name, e.g. `acme/acme-cli` |
| `{{version}}` | Version from the heading, or the heading text when there is none |
| `{{title}}` | Full heading text, e.g. `1.4.0 - 2026-12-04` |
| `{{date}}` | `YYYY-MM-DD` date from the heading, or empty |
| `{{body}}` | Entry text without markdown: `•` bullets, links reduced to their text |
| `{{url}}` | Link to the changelog at the pushed commit |

An unknown placeholder fails the run before anything is sent. Links can change how a network treats
a post: the X API, for example, charges more for posts with a URL. The default template has none.

## Modes

| `mode` | Result in Publora |
|---|---|
| `draft` (default) | A draft. Nothing is published until someone schedules it. |
| `schedule` | Scheduled for `scheduled-time`. |
| `publish` | Published right away. |

Publora checks each post against each network's rules, such as length and required media. If a
network rejects a post, the step fails and the job summary shows the API error. Instagram, TikTok
and YouTube require media, so text posts can go there only as drafts.

## Inputs

| Input | Default | Description |
|---|---|---|
| `api-key` | required | Publora API key. Pass it from a secret. |
| `platforms` | required | Connection IDs, separated by commas or newlines. `publora-playground` tests without publishing. |
| `source` | `posts` | `posts` or `changelog`. |
| `path` | `social` / `CHANGELOG.md` | Posts folder or changelog file, relative to the repository root. |
| `post` | | Send this post folder regardless of the event. |
| `mode` | `draft` | `draft`, `schedule` or `publish`. Post files can override it. |
| `scheduled-time` | | ISO 8601 time with a time zone, required for `schedule`. Example: `2027-01-15T09:00:00Z`. |
| `template` | `{{name}} {{version}}\n\n{{body}}` | Post text for the changelog source. |
| `max-posts` | `3` | Maximum number of new posts or entries one run may send. |
| `dry-run` | `false` | Print the posts to the log and the job summary without sending them. |
| `github-token` | `${{ github.token }}` | Token used to read the repository. Needs `contents: read`. |
| `api-url` | `https://api.publora.com` | Publora API base URL. Must be `https`. |

## Outputs

| Output | Description |
|---|---|
| `posts` | JSON array of created posts: `[{"name", "postGroupId", "scheduledTime"}]`. `name` is `folder/file.md` or the changelog version. `postGroupId` is `null` for `publora-playground`. |
| `count` | Number of posts created. |

## Recipes

### Resend a post by hand

```yaml
on:
  workflow_dispatch:
    inputs:
      post:
        description: Post folder inside social/
        required: true

jobs:
  publish:
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - uses: publora/publora-action@v1
        with:
          api-key: ${{ secrets.PUBLORA_API_KEY }}
          platforms: linkedin-Tz9W5i6ZYG
          post: ${{ inputs.post }}
```

### Schedule everything for the next morning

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

### release-please

Merging the release PR is a regular push that adds the new changelog entry, so the changelog workflow
above works without changes.

A file committed by a bot with the default `GITHUB_TOKEN` does not trigger other workflows. If your
release tool commits the changelog directly, let it push with a GitHub App token or a personal access
token, or run this Action as a later step of the same job.

### Use the result

```yaml
- id: publora
  uses: publora/publora-action@v1
  with:
    api-key: ${{ secrets.PUBLORA_API_KEY }}
    platforms: linkedin-Tz9W5i6ZYG
- if: steps.publora.outputs.count != '0'
  env:
    POSTS: ${{ steps.publora.outputs.posts }}
  run: echo "$POSTS" | jq .
```

## Security

- **Secrets.** The Action receives only your Publora API key. Social network tokens stay in
  Publora. The key is masked in logs and sent only to `api-url` over https.
- **Permissions.** It needs `contents: read` and nothing else. It does not check out or execute
  repository code.
- **Merged text only.** Pull request events are refused, so text is published only after it is merged.
- **Untrusted text.** Post text is printed with workflow commands disabled, so a line such as
  `::add-mask::` in a post has no effect on the runner.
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
