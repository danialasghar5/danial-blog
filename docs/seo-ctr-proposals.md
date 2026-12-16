# SEO title and description proposals for protected pages

> **2026-12-16:** superseded by `docs/seo-metadata-audit-2026-12.md`, which applies A1–A5 and B1–B8 (A6 unchanged).

Audit date: 2026-12-02, branch `seo/adsense-readiness-audit`, from `node scripts/seo-audit.mjs` on a
clean build. Every URL below is in `.seo-baseline/baseline.json`, so under TOOLS_ROADMAP.md §1 rule 12
nothing here has been changed. Each row needs the owner's approval; approved rows are applied one commit
per page, then `npm run seo:baseline` refreshes the snapshot and §17 records the decision.

Length limits used: title ≤ 60 characters, description ≤ 155 (≤ 160 on `/tools/*`, §14.1). Lengths in
brackets are character counts of the exact string.

## A. Objective defects found by the audit (over-length)

| # | URL | Field | Current | Proposed | Search intent / keyword | Why | Risk |
|---|---|---|---|---|---|---|---|
| A1 | `/` | title | Danial Asghar — Reliability Engineering for Rails & AI Backends [63] | Danial Asghar — Rails Reliability Engineering & AI Backends [59] | Brand/navigational: "danial asghar", "rails reliability engineer" | Fits the ~60-char display so "AI Backends" is not cut to "…"; keeps the brand first and "Rails" earlier | Low. Homepage ranks on the brand term; the keyword order change is small |
| A2 | `/blog/` | title | Writing on Rails Reliability & Background Jobs — Danial Asghar [62] | Rails Reliability & Background Jobs Blog — Danial Asghar [56] | "rails reliability blog", "rails background jobs blog" | Drops the filler "Writing on", adds the word "Blog" people type, stays under 60 | Low. The index page has no head-term rankings to lose |
| A3 | `/services/` | title | Rails Reliability Consulting — Background Jobs, Sidekiq, Postgres [65] | Rails Reliability Consulting: Sidekiq, Jobs & Postgres [54] | "rails consulting", "sidekiq consultant", "rails reliability consulting" | Google truncates at ~60, cutting "Postgres"; the shorter form keeps all three services visible | Low-medium. Services page is a lead page; the head term "Rails Reliability Consulting" is unchanged |
| A4 | `/blog/postgres-lock-modes-rails/` | description | Every Rails row-lock mode: FOR UPDATE, FOR NO KEY UPDATE, FOR SHARE, SKIP LOCKED and advisory locks — when to use each and how the wrong one causes deadlocks. [158] | Every Rails row-lock mode — FOR UPDATE, FOR NO KEY UPDATE, FOR SHARE, SKIP LOCKED, advisory locks — when to use each and how the wrong one deadlocks. [149] | "postgres lock modes rails", "for no key update rails" | Same keywords, three characters under the limit so the closing benefit is not truncated | Low. Descriptions are not a ranking factor; only the snippet changes |
| A5 | `/blog/rails-connection-pool-exhaustion/` | description | ActiveRecord::ConnectionTimeoutError means threads outnumber pool connections. Size the pool per process, find hidden consumers, stay under max_connections. [156] | ActiveRecord::ConnectionTimeoutError means threads outnumber pool connections. Size the pool per process, find hidden consumers, respect max_connections. [153] | "activerecord connectiontimeouterror", "rails connection pool exhaustion" | One character over the limit today; "respect" says the same in fewer | Low |
| A6 | `/blog/sidekiq-job-runs-twice-at-least-once-delivery/` | FAQPage JSON-LD vs. visible heading | Question "Why did my Sidekiq job run twice?" vs. H2 "Why did my Sidekiq job run twice? The five windows" | **No change recommended.** The question is visible as the first sentence of the heading, which satisfies Google's "visible on the page" rule; renaming the H2 would change its anchor id (`#why-did-my-sidekiq-job-run-twice-the-five-windows`) and break inbound deep links | "sidekiq job ran twice" | Recorded so the audit's `faq-partial` warning is a known, accepted state | None if left alone |

## B. CTR improvements (metadata is valid but short or generic)

| # | URL | Field | Current | Proposed | Search intent / keyword | Why | Risk |
|---|---|---|---|---|---|---|---|
| B1 | `/topics/` | description | Browse the blog by topic — curated hubs on backend reliability engineering. [75] | Topic hubs on Rails reliability: background jobs with Sidekiq and Solid Queue, Postgres locking and concurrency, and AI backends, each with a start-here guide. [159 → trim "each with a start-here guide" if the 155 limit is enforced] | Navigational, "rails reliability topics" | Names the hubs and the technologies, which is what the snippet is judged on | Low |
| B2 | `/topics/background-jobs/` | title | Background Jobs & Async — Danial Asghar [39] | Rails Background Jobs: Sidekiq & Solid Queue Guides [51] | "rails background jobs", "sidekiq guide", "solid queue guide" | The current title has no "Rails", "Sidekiq" or "Solid Queue"; the hub is the natural landing page for those head terms | Medium. The H1 "Background Jobs & Async" stays; only `<title>` changes. Watch Search Console for 4 weeks |
| B3 | `/topics/background-jobs/` | description | Sidekiq, Solid Queue, and the reliability contract of at-least-once delivery. [77] | Rails background jobs explained: why Sidekiq and Solid Queue run jobs twice, idempotent workers, retries and backoff, queue latency, plus free sizing tools. [156 → drop "plus" to fit 155] | as B2 | Lists what the hub actually contains, including the new "Tools for this topic" block | Low |
| B4 | `/topics/database-reliability/` | title | Database Reliability — Danial Asghar [36] | Postgres Reliability in Rails: Locks, Deadlocks & Pools [55] | "postgres rails locking", "rails deadlock", "postgres reliability" | "Database Reliability" alone matches no query people type; the proposal names the database and the three problems the posts solve | Medium. Same caveat as B2 |
| B5 | `/topics/database-reliability/` | description | Postgres locking, transactions, isolation, and races — where correctness is enforced. [85] | Postgres reliability in Rails: row locks and deadlocks, lock modes, finding blockers in pg_locks, timeouts and connection pools, with free tools for each. [154] | as B4 | Concrete contents instead of an abstract line | Low |
| B6 | `/about/` | description | Danial Asghar — Senior Backend Engineer. Building and scaling production Rails, Shopify, and AWS applications. [110] | Danial Asghar is a senior backend engineer writing about Rails reliability: background jobs, Postgres concurrency and AI backends, backed by open-source code. [158 → cut "backed by open-source code" to fit 155] | Brand: "danial asghar" | Matches what the site is about now (reliability writing and tools) rather than the earlier portfolio framing; "Shopify" and "AWS" no longer appear on the page | Low |
| B7 | `/contact/` | description | Get in touch with Danial Asghar about freelance and contract engineering work. [78] | Contact Danial Asghar, senior Rails backend engineer, about consulting on background jobs, Sidekiq, Solid Queue and Postgres reliability. Email or GitHub. [154] | "contact danial asghar", "rails consultant contact" | Names the specialties so a searcher knows the page is relevant before clicking | Low |
| B8 | `/tools/` | description | Free, client-side developer tools for Rails reliability: connection-pool sizing for Puma, Sidekiq, and Postgres. [112] | Free in-browser tools for Rails reliability: Sidekiq retries, queue capacity, Puma and connection-pool sizing, Postgres deadlocks, lock modes, safe migrations. [159, within the 160 allowed on /tools/*] | "rails developer tools", "sidekiq calculator", "postgres deadlock tool" | The current text describes the hub when it held one tool; it now lists eleven | Low |

## C. At the limit, no action

`/tools/jobs/` (160), `/tools/retry-backoff-jitter-visualizer/` (160), `/tools/postgres/` (159),
`/tools/postgres-deadlock-analyzer/` (157) and `/tools/connection-pool-calculator/` (156) are over 155
but within the 160 the roadmap allows for tool pages. They are reported as warnings by the audit and
need no change.

## How to apply an approved row

1. Edit only the field named, in the page or MDX frontmatter (`seoTitle` / `seoDescription` for posts;
   the `title=` / `description=` props for pages; `src/data/topics.ts` `blurb` feeds hub descriptions).
2. `npm run seo:check` will fail on that URL with the exact before/after; confirm it matches the row.
3. `npm run seo:baseline`, commit the page change and the baseline together, add the §17 entry.
