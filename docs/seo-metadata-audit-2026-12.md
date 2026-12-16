# Site-wide title and meta description audit (2026-12-16)

Branch `seo/metadata-ctr-upgrade`, from `main` at 0f25762. Not live until the owner approves the push. After the push,
`npm run seo:baseline` refreshes `.seo-baseline/baseline.json` (all 48 protected URLs change, because the WebSite
JSON-LD description on every page is the new homepage description). This document supersedes the open rows in
`docs/seo-ctr-proposals.md`: A1–A5 and B1–B8 are applied here, in the same or a tighter form. A6 stays as it was
(no change).

## Rules applied

- Titles are 50–60 characters, and descriptions are 140–155, on all 48 indexable pages. `/404` is noindex.
- Article and tool titles front-load the error, command or comparison. Hub and portfolio pages lead with the name
  and role ("Danial Asghar — Senior Ruby on Rails & PostgreSQL Engineer").
- Descriptions put the symptom or decision first, then the concrete fix or trade-off.
- Every title and description is unique (checked on the build).
- og:title, og:description, twitter:title and twitter:description come from the same props in `BaseHead.astro`, so
  they match on every page (checked on the build).
- The JSON-LD description on every post with `hasCustomSchema: true` now equals its meta description. Six of the
  eleven had drifted. Hub CollectionPage, tool and project Article descriptions follow the same props.
- H1s and visible subtitles are unchanged. New wording goes into `seoTitle` / `seoDescription` fields (posts, tools,
  projects, topic hubs) or `seoTitle` (tool groups). Projects and topic hubs gained these optional fields for this.
- Unchanged: URLs, slugs, canonicals, redirects, `robots.txt`, the sitemap, OG image endpoints, `/api/rails-news`,
  favicon/manifest, headers and JSON-LD `@type`s. No ratings were added.

## Deliberate choices

- `/blog/rails-connection-pool-exhaustion/`: the title that reached page 1 is kept. Only the description is
  trimmed (156 → 153; A5).
- Short article titles (45–48 characters) are extended at the end only, so the query they already front-load
  stays first.
- On project pages the Article `headline` follows the `<title>`, as it already did ("AI Lead Engine — Danial
  Asghar" before), so four project headlines change with their titles.
- The seo-audit warning `faq-partial` on the Sidekiq "runs twice" post existed before this change. It is left as
  it is, for the reasons in A6.

## Changed pages (35)

| URL | Title chars | Desc chars | Old title | New title | Old description | New description |
|---|---|---|---|---|---|---|
| `/` | 63 → 58 | 116 → 155 | Danial Asghar — Reliability Engineering for Rails & AI Backends | Danial Asghar — Senior Ruby on Rails & PostgreSQL Engineer | Senior backend engineer building reliable Rails systems, high-volume APIs, async workflows, and AI-powered products. | Rails jobs running twice, Postgres deadlocks or pool timeouts? Senior Rails & PostgreSQL engineer Danial Asghar writes the production fixes and free tools. |
| `/about/` | 21 → 56 | 110 → 145 | About — Danial Asghar | About Danial Asghar — Senior Rails & PostgreSQL Engineer | Danial Asghar — Senior Backend Engineer. Building and scaling production Rails, Shopify, and AWS applications. | Danial Asghar is a senior backend engineer building production Rails, Postgres, Shopify and AWS systems, from async job pipelines to LLM workers. |
| `/blog/` | 62 → 56 | 120 → 149 | Writing on Rails Reliability & Background Jobs — Danial Asghar | Rails Reliability & Background Jobs Blog — Danial Asghar | Production-grounded writing on Rails architecture, background processing, database reliability, and AI-powered backends. | Rails jobs that run twice, slow queues, Postgres deadlocks and pool timeouts: production write-ups with the SQL, config and code that fixed each one. |
| `/blog/find-blocking-queries-postgres-pg-locks/` | 47 → 55 | 150 → 150 | Find Blocking Queries in Postgres with pg_locks | Find Blocking Queries in Postgres with pg_locks (Rails) | _unchanged_ | _unchanged_ |
| `/blog/idempotent-ai-workers-rails/` | 48 → 57 | 148 → 148 | Idempotent Sidekiq Workers for LLM Calls (Rails) | Idempotent Sidekiq Workers for LLM Calls: No Double Bills | _unchanged_ | _unchanged_ |
| `/blog/postgres-lock-modes-rails/` | 47 → 60 | 158 → 149 | Postgres Lock Modes in Rails: FOR UPDATE & More | Postgres Lock Modes in Rails: FOR UPDATE, SKIP LOCKED & More | Every Rails row-lock mode: FOR UPDATE, FOR NO KEY UPDATE, FOR SHARE, SKIP LOCKED and advisory locks — when to use each and how the wrong one causes deadlocks. | Every Rails row-lock mode — FOR UPDATE, FOR NO KEY UPDATE, FOR SHARE, SKIP LOCKED, advisory locks — when to use each and how the wrong one deadlocks. |
| `/blog/rails-connection-pool-exhaustion/` | 60 → 60 | 156 → 153 | _unchanged_ | _unchanged_ | ActiveRecord::ConnectionTimeoutError means threads outnumber pool connections. Size the pool per process, find hidden consumers, stay under max_connections. | ActiveRecord::ConnectionTimeoutError means threads outnumber pool connections. Size the pool per process, find hidden consumers, respect max_connections. |
| `/blog/rails-deadlock-activerecord/` | 45 → 58 | 150 → 150 | Fix ActiveRecord::Deadlocked (40P01) in Rails | Fix ActiveRecord::Deadlocked (40P01) in Rails and Postgres | _unchanged_ | _unchanged_ |
| `/blog/sidekiq-job-runs-twice-at-least-once-delivery/` | 47 → 55 | 146 → 146 | Why Sidekiq Jobs Run Twice — and How to Stop It | Why Sidekiq Jobs Run Twice — and How to Stop Duplicates | _unchanged_ | _unchanged_ |
| `/blog/sidekiq-retry-strategy-transient-vs-permanent-failures/` | 48 → 58 | 135 → 146 | Sidekiq Retry: Default Count, Interval & Backoff | Sidekiq Retry: Default Count, Interval & Backoff Explained | Sidekiq's default retry count, the backoff formula, and when to stop. Set retry intervals right — and skip jobs that can never succeed. | Sidekiq retries a failed job 25 times over about three weeks. See the backoff formula, tune retry intervals, and skip jobs that can never succeed. |
| `/blog/solid-queue-vs-sidekiq/` | 54 → 54 | 139 → 155 | _unchanged_ | _unchanged_ | Not a feature table. When Solid Queue wins, when Sidekiq wins, and the one question that usually decides it — from a senior Rails engineer. | Choosing between Solid Queue and Sidekiq? It’s not a throughput threshold: it’s where your complexity lives and whether your database can absorb the queue. |
| `/blog/why-background-jobs-are-slow/` | 47 → 58 | 150 → 150 | Why Sidekiq Jobs Are Slow: Latency vs Execution | Why Sidekiq Jobs Are Slow: Queue Latency vs Execution Time | _unchanged_ | _unchanged_ |
| `/contact/` | 23 → 53 | 78 → 154 | Contact — Danial Asghar | Contact Danial Asghar — Rails & PostgreSQL Consulting | Get in touch with Danial Asghar about freelance and contract engineering work. | Contact Danial Asghar, senior Rails backend engineer, about consulting on background jobs, Sidekiq, Solid Queue and Postgres reliability. Email or GitHub. |
| `/privacy/` | 30 → 60 | 100 → 152 | Privacy Policy — Danial Asghar | Privacy Policy: Analytics, Newsletter, Tools — Danial Asghar | How Danial Asghar's site handles analytics, newsletter sign-ups, and the in-browser developer tools. | What this site collects: cookieless Cloudflare Web Analytics and newsletter emails. No ads or tracking cookies; the developer tools run in your browser. |
| `/projects/` | 24 → 56 | 104 → 151 | Projects — Danial Asghar | Projects by Danial Asghar — Rails, Shopify & AI Backends | Applications, tools, and SaaS extensions I've designed, built, and shipped with Rails, Shopify, and AWS. | Systems Danial Asghar designed and shipped: async LLM lead scoring, AI ticket triage, a Shopify UGC app and zero-upload PDF tools, with the trade-offs. |
| `/projects/ai-lead-engine/` | 30 → 56 | 129 → 152 | AI Lead Engine — Danial Asghar | AI Lead Engine: Live LLM Lead Scoring in Rails 8, No SPA | LLM lead scoring is asynchronous, but users expect results to appear live — without adding a single-page app to get real-time UI. | LLM lead scoring runs in the background, yet results must appear live. Rails 8, Solid Queue and Turbo Streams push each score into the page with no SPA. |
| `/projects/ai-support-ticket-triage-engine/` | 47 → 60 | 146 → 149 | AI Support Ticket Triage Engine — Danial Asghar | AI Support Ticket Triage: LLM Classification Off the Request | Support queues fill with unclassified tickets, but moving triage to an LLM puts a slow, non-deterministic, failure-prone call in the request path. | Support tickets pile up unclassified, and an inline LLM call is slow and flaky. Idempotent Sidekiq workers and OpenAI Structured Outputs triage them. |
| `/projects/covetpics/` | 48 → 60 | 135 → 152 | CovetPics — Shopify UGC Platform — Danial Asghar | CovetPics: Shopify UGC App on Rails — Webhooks & Rate Limits | Showing user-generated content on storefronts means running reliably inside Shopify — around its APIs, rate limits, and lossy webhooks. | Showing user-generated content on Shopify stores means living with API rate limits and lossy webhooks. Rails sync with reconciliation keeps it accurate. |
| `/projects/docifylab/` | 60 → 60 | 109 → 148 | _unchanged_ | _unchanged_ | Online PDF and citation tools upload CVs, statements and unpublished manuscripts to servers nobody can audit. | Online PDF and citation tools upload private files to servers nobody can audit. DocifyLab runs qpdf in WebAssembly inside sealed CSP frames instead. |
| `/projects/interstride/` | 27 → 58 | 147 → 155 | Interstride — Danial Asghar | Interstride: Career Data Sync With Sidekiq Off the Request | International-student career data lives across slow, rate-limited third-party services; fetching it inline would make the product slow and fragile. | Career data lives in slow, rate-limited third-party APIs, so inline fetches made pages slow. Sidekiq pipelines sync it into Postgres incrementally instead. |
| `/services/` | 65 → 54 | 142 → 142 | Rails Reliability Consulting — Background Jobs, Sidekiq, Postgres | Rails Reliability Consulting: Sidekiq, Jobs & Postgres | _unchanged_ | _unchanged_ |
| `/terms/` | 28 → 56 | 148 → 148 | Terms of Use — Danial Asghar | Terms of Use for Articles and Free Tools — Danial Asghar | _unchanged_ | _unchanged_ |
| `/tools/` | 57 → 57 | 112 → 151 | _unchanged_ | _unchanged_ | Free, client-side developer tools for Rails reliability: connection-pool sizing for Puma, Sidekiq, and Postgres. | Free in-browser tools for Rails reliability: Sidekiq retries, queue capacity, Puma and pool sizing, Postgres deadlocks, lock modes and safe migrations. |
| `/tools/jobs/` | 35 → 55 | 160 → 149 | Jobs & Queues Tools \| Danial Asghar | Sidekiq & Background Job Tools: Retries, Queues, Memory | Background job tools for Rails teams: retry schedules, jitter, queue capacity and Sidekiq memory sizing, worked out from your own numbers. Runs in your browser. | Background job tools for Rails teams: retry schedules, jitter, queue capacity and Sidekiq memory sizing, from your own numbers. Runs in your browser. |
| `/tools/json-formatter/` | 50 → 50 | 159 → 154 | _unchanged_ | _unchanged_ | Format, minify and validate JSON with exact error positions, sort keys, browse a tree and copy it as a Ruby hash. Big numbers stay exact. Runs in your browser. | Format, minify and validate JSON with exact error positions, sort keys, browse a tree and copy it as a Ruby hash. Big numbers stay exact. Runs in-browser. |
| `/tools/jwt-decoder/` | 38 → 52 | 160 → 144 | JWT Decoder & HS256 Signature Verifier | JWT Decoder & HS256 Signature Verifier (Client-Side) | Decode a JWT header and payload, see exp, iat and nbf as dates with an expiry check, and verify HS256/384/512 signatures. Runs in your browser; nothing is sent. | Decode a JWT header and payload, read exp, iat and nbf as dates with an expiry check, and verify HS256/384/512 signatures. Runs in your browser. |
| `/tools/postgres-deadlock-analyzer/` | 46 → 55 | 157 → 155 | Postgres Deadlock Analyzer: Read 40P01 Reports | Postgres Deadlock Analyzer: Read 40P01 Deadlock Reports | Paste a Postgres deadlock log or Rails 40P01 error to see the wait cycle, the lock pattern behind it and Rails fixes. Runs in your browser, nothing uploaded. | Paste a Postgres deadlock log or Rails 40P01 error to see the wait cycle, the lock pattern behind it and the Rails fix. Runs in your browser; nothing sent. |
| `/tools/postgres/` | 45 → 54 | 159 → 153 | Postgres & ActiveRecord Tools \| Danial Asghar | Postgres & ActiveRecord Tools: Deadlocks, Locks, Pools | Postgres tools for Rails teams: read a deadlock report, look up which lock a statement or migration takes, and size your connection pool. Runs in your browser. | Postgres tools for Rails teams: read a deadlock report, see the lock a statement or migration takes, and size your connection pool. Runs in your browser. |
| `/tools/puma-workers-threads-calculator/` | 48 → 56 | 154 → 154 | Puma Workers & Threads Calculator — Sizing Guide | Puma Workers & Threads Calculator — puma.rb Sizing Guide | _unchanged_ | _unchanged_ |
| `/tools/retry-backoff-jitter-visualizer/` | 56 → 56 | 160 → 155 | _unchanged_ | _unchanged_ | Simulate exponential backoff with full, equal or decorrelated jitter, see how retries from many clients spread out, and copy Sidekiq code. Runs in your browser. | Simulate exponential backoff with full, equal or decorrelated jitter, see how retries from many clients spread out, and copy Sidekiq code. Runs in-browser. |
| `/tools/time/` | 32 → 54 | 154 → 154 | Time & IDs Tools \| Danial Asghar | Cron, Unix Timestamp & UUID/ULID Tools — Danial Asghar | _unchanged_ | _unchanged_ |
| `/tools/uuid-ulid-generator/` | 42 → 57 | 145 → 145 | UUID v7, v4 and ULID Generator and Decoder | UUID v7, v4 & ULID Generator and Decoder, With Timestamps | _unchanged_ | _unchanged_ |
| `/topics/` | 22 → 51 | 75 → 149 | Topics — Danial Asghar | Rails & Postgres Reliability Topics — Danial Asghar | Browse the blog by topic — curated hubs on backend reliability engineering. | Rails reliability by topic: background jobs with Sidekiq and Solid Queue, and Postgres locks, deadlocks, timeouts and connection pools in production. |
| `/topics/background-jobs/` | 39 → 51 | 77 → 153 | Background Jobs & Async — Danial Asghar | Rails Background Jobs: Sidekiq & Solid Queue Guides | Sidekiq, Solid Queue, and the reliability contract of at-least-once delivery. | Rails jobs that run twice, retry forever or sit in the queue: guides to idempotent Sidekiq and Solid Queue jobs, retry backoff, latency and sizing tools. |
| `/topics/database-reliability/` | 36 → 55 | 85 → 153 | Database Reliability — Danial Asghar | Postgres Reliability in Rails: Locks, Deadlocks & Pools | Postgres locking, transactions, isolation, and races — where correctness is enforced. | Postgres reliability in Rails: row locks and deadlocks, lock modes, finding blockers in pg_locks, timeouts and connection pools, plus free browser tools. |

## Already within the rules, unchanged (13; title chars / description chars)

- `/blog/building-docifylab-zero-upload-pdf-research-tools/` (53 / 151)
- `/blog/how-solid-queue-works/` (50 / 148)
- `/blog/postgres-race-conditions-row-locks-rails/` (59 / 143)
- `/blog/rails-multi-db-prepare-migrate/` (54 / 147)
- `/tools/connection-pool-calculator/` (59 / 146)
- `/tools/cron-expression-explainer/` (51 / 151)
- `/tools/job-queue-capacity-calculator/` (54 / 142)
- `/tools/postgres-lock-modes/` (50 / 153)
- `/tools/postgres-timeout-config-builder/` (57 / 151)
- `/tools/rails-safe-migration-checker/` (54 / 146)
- `/tools/sidekiq-concurrency-memory-planner/` (53 / 154)
- `/tools/sidekiq-retry-calculator/` (52 / 152)
- `/tools/unix-timestamp-converter/` (56 / 152)
