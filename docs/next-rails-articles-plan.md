# Next Rails articles: plan for upcoming releases

Last reviewed 2026-12-12. Source: the "Next 10 Rails Articles — Triage & Decision" note (2026-12-12),
corrected against this repo and primary sources. That note was written without repo or web access,
so several of its blockers did not hold; the corrections are recorded below.

**Release 1 (shipped 2026-12-12):** #10, `rails-multi-db-prepare-migrate`.
Everything else waits here. One article per release; each goes through the usual gates
(`npm test`, build, `security:check`, `seo:check`, `seo:audit`) and checks every claim against a
primary source before it is written.

## Corrections to the triage note

- **All three "may not exist" tools are live:** `/tools/postgres-timeout-config-builder/`,
  `/tools/retry-backoff-jitter-visualizer/`, `/tools/rails-safe-migration-checker/`. Link them freely.
- **"The planned retry-schedule piece" is not an article.** It is the live tool
  `/tools/sidekiq-retry-calculator/` (roadmap #1). Retry backoff is already covered by the live post
  `sidekiq-retry-strategy-transient-vs-permanent-failures` (sections "Exponential backoff and jitter",
  `sidekiq_retry_in`).
- **#4, #5 and #9 are verifiable** (checked 2026-12-12, see each row). They are no longer blocked on
  facts, only on writing time.
- **Build command is `npm run build`**, not `pnpm build`.

## Live coverage that decides each topic

Counted in the live posts on `main` (51e762b):

| Live page | Already covers |
|---|---|
| `postgres-lock-modes-rails` | `with_lock` (9 mentions), `FOR NO KEY UPDATE` (17), `lock_timeout` |
| `find-blocking-queries-postgres-pg-locks` | idle in transaction (10), `lock_timeout` (7), `statement_timeout` (3); H2 "Bounding lock waits with timeouts" |
| `rails-connection-pool-exhaustion` | PgBouncer (7), prepared statements |
| `how-solid-queue-works` | H2 "The polling model, and where latency comes from" |
| `sidekiq-retry-strategy-transient-vs-permanent-failures` | jitter (9), `sidekiq_retry_in` (2) |
| `/tools/postgres-timeout-config-builder/` | the three Postgres timeouts (tool guide) |

## The queue

Order is by search value and how little the topic overlaps live pages.

| Next | # | Article | Slug | Primary query | Route | Tool / internal links |
|---|---|---|---|---|---|---|
| 1 | 5 | Active Job Continuations | `rails-active-job-continuations` | active job continuations | New post | `how-solid-queue-works`, `/tools/job-queue-capacity-calculator/` |
| 2 | 9 | Solid Queue batch jobs | `solid-queue-batches-rails` | solid queue batches | New post **and fix `solid-queue-vs-sidekiq`** (see below) | `solid-queue-vs-sidekiq`, `/tools/job-queue-capacity-calculator/` |
| 3 | 4 | Rails 8.0 end of life → 8.1 | `rails-8-0-eol-upgrade` | rails 8.0 end of life | New post | `/tools/rails-safe-migration-checker/` |
| 4 | 2 | Solid Queue behind PgBouncer | `solid-queue-pgbouncer-production` | solid queue pgbouncer | New post, narrow angle only | `rails-connection-pool-exhaustion`, `/tools/connection-pool-calculator/` |
| 5 | 3 | Tuning Solid Queue on Postgres | `scaling-solid-queue-postgres` | solid queue polling interval | New post only if it is about tuning (`polling_interval`, `batch_size`, processes/threads); otherwise extend `how-solid-queue-works` | `/tools/job-queue-capacity-calculator/` |
| — | 6 | Postgres timeouts | — | postgres statement_timeout | **Not a new post.** Would compete with the timeout builder's guide and find-blocking-queries. Deepen the tool guide instead | `/tools/postgres-timeout-config-builder/` |
| — | 7 | `sidekiq_retry_in` backoff and jitter | — | sidekiq retry interval | **Not a new post.** Extend the retry-strategy post's backoff section if Search Console shows the query | `/tools/sidekiq-retry-calculator/`, `/tools/retry-backoff-jitter-visualizer/` |
| — | 1 | `with_lock` vs `FOR NO KEY UPDATE` | — | activerecord with_lock | **No change yet.** `postgres-lock-modes-rails` already covers both. Revisit only if Search Console shows impressions without clicks | `/tools/postgres-lock-modes/` |
| — | 8 | Transactions left idle holding locks | — | idle in transaction rails | **No change.** It is the core of `find-blocking-queries-postgres-pg-locks` | `/tools/postgres-deadlock-analyzer/` |

## Verified facts per topic (2026-12-12)

### #5 Active Job Continuations

- Shipped in Rails 8.1. Source: `activejob/lib/active_job/continuable.rb` on `8-1-stable`; Active Job
  CHANGELOG entry "Allow jobs to the interrupted and resumed with Continuations".
- API seen in source: `include ActiveJob::Continuable`; `step(step_name, start: nil, isolated: false)`;
  `resume_options` defaults to `{ wait: 5.seconds }`; `resume_errors_after_advancing` defaults to `true`.
- Before writing: read the full `continuable.rb`, `continuation.rb` and the 8.1 guide section; run every
  example on Rails 8.1.4.1. State which adapters support interruption (check the source; do not assume).

### #9 Solid Queue batch jobs

- The Solid Queue README has "Batch jobs", "Batch progress and counters", "Batch maintenance" and
  "Clearing batches" sections. GitHub release notes first mention batches in v1.7.0 (2026-08-21);
  latest release is v1.7.2 (2026-11-03).
- Before writing: confirm the version that introduced batches from the CHANGELOG or release notes, and
  take the API only from the README and source.
- **Stale content to fix in the same release:** `solid-queue-vs-sidekiq` presents batches as a paid
  Sidekiq feature with no Solid Queue equivalent (body line ~140, key takeaways, FAQ "When is Sidekiq
  still the better choice?"). That FAQ text is in protected JSON-LD, so the change needs an owner-approved
  seo-regression diff.

### #4 Rails 8.0 end of life

- Rails 8.0: security support ended 2026-11-07 (endoflife.date). Last releases 8.0.5.2 and 8.1.4.1,
  both 2026-11-04 (rubygems.org).
- Before writing: confirm the dates on rubyonrails.org's maintenance policy page.
- **Do not mention the "Active Storage variant RCE" until it has a GHSA or CVE link.** Nothing checked
  so far confirms it.

### #2 Solid Queue behind PgBouncer

- Mechanics are stable (transaction pooling, `FOR UPDATE SKIP LOCKED`, prepared statements).
- The triage's "issue #537" error text is unverified. Quote an issue only after reading it.

### #3 Tuning Solid Queue

- The triage's "issue #508 CPU spike" is unverified. Same rule as #2.

## Rules carried from the roadmap

- Every version-specific claim needs a primary source (Rails source on the matching `*-stable` branch,
  a CHANGELOG, release notes, or official docs). Record the source in the commit message.
- Link only live tools (check `src/content/tools/*.mdx` `status: live`).
- Each post: `category` from the topic hubs, TechArticle + FAQPage JSON-LD whose FAQ questions match the
  visible H3s exactly, a share card in `scripts/og/cards.mjs` built from the article's real content.
- Retrofits to live posts change protected pages: show the `seo-regression` diff and get the owner's
  yes before pushing.
