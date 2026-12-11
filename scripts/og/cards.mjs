// One entry per share card. To add a card for a new post, copy the entry that
// is closest in shape, change slug/title/topic, pick an accent by topic and a
// motif from motifs.mjs, and fill its data from the article itself.
//
//   out     path under public/ (posts: og/<slug>.png; keep existing filenames,
//           they are referenced by ogImage frontmatter and JSON-LD)
//   title   the post title; "\n" forces a line break, "\u00a0" keeps words together
//   topic   the footer line (topic hub or tool group), never above the title
//   accent  emerald | cyan (Postgres), amber | coral (queues), violet (AI),
//           lime (time), ruby (site default only)
//   layout  split | split-wide | mirror | band | band-top | type
//   motif   a key of MOTIFS in motifs.mjs; data is that motif's input

const DB = 'Database Reliability';
const JOBS = 'Background Jobs & Async';

// Postgres row-level lock conflicts (docs table 13.3), requested x held.
const ROW_LOCKS = {
	labels: ['FOR KEY SHARE', 'FOR SHARE', 'FOR NO KEY UPDATE', 'FOR UPDATE'],
	conflicts: ['0001', '0011', '0111', '1111'],
};
// Postgres table-level lock conflicts (docs table 13.2).
const TABLE_LOCKS = {
	labels: ['ACCESS SHARE', 'ROW SHARE', 'ROW EXCLUSIVE', 'SHARE UPDATE EXCLUSIVE', 'SHARE', 'SHARE ROW EXCLUSIVE', 'EXCLUSIVE', 'ACCESS EXCLUSIVE'],
	conflicts: ['00000001', '00000011', '00001111', '00011111', '00110111', '00111111', '01111111', '11111111'],
};

export const cards = [
	// ---------------------------------------------------------------- posts
	{
		slug: 'building-docifylab-zero-upload-pdf-research-tools',
		out: 'og/building-docifylab-zero-upload-pdf-research-tools.png',
		title: 'Building DocifyLab: 23+ Zero-Upload PDF, Redaction & Academic Reference Tools on the Edge',
		topic: 'Projects · DocifyLab', accent: 'cyan', layout: 'band', motif: 'logPanel',
		data: {
			// The /workspace/* frame's real Content-Security-Policy (docifylab.org, 2026-12-08).
			lines: [
				"script-src 'self' 'wasm-unsafe-eval';",
				"connect-src 'self' https://api.crossref.org https://api.openalex.org;",
				"form-action 'none'; frame-ancestors 'self'",
			],
			highlight: { "'wasm-unsafe-eval'": 'a', "connect-src": 'f', "'none'": 'e' },
		},
	},
	{
		slug: 'rails-multi-db-prepare-migrate',
		out: 'og/rails-multi-db-prepare-migrate.png',
		title: 'Rails db:prepare vs db:migrate with Multiple Databases',
		topic: DB, accent: 'cyan', layout: 'band', motif: 'resultTable',
		data: {
			// The article's comparison table: what each task does to a database (Rails source, 7-2/8-0/8-1-stable).
			columns: ['task', 'missing database', 'no schema_migrations', 'seeds'],
			rows: [
				{ cells: ['db:migrate (before 8.0)', 'fails', 'migrations only', 'never'] },
				{ cells: ['db:migrate (8.0+)', 'create + load', 'load schema', 'never'] },
				{ cells: ['db:prepare (8.0+)', 'create + load', 'load schema', 'new primary'], hot: true },
			],
		},
	},
	{
		slug: 'postgres-race-conditions-row-locks-rails',
		out: 'og/postgres-race-conditions-row-locks-rails.png',
		title: 'Fixing Postgres Race Conditions & Row-Level Deadlocks in Production Rails',
		topic: DB, accent: 'emerald', layout: 'band-top', motif: 'lockTimeline',
		data: { query: 'Reward.lock("FOR UPDATE").find(id)', t1: 'FOR UPDATE   reads 1, writes 0', t2wait: 'waits for the row lock', t2: 'reads 0: out of stock' },
	},
	{
		slug: 'rails-connection-pool-exhaustion',
		out: 'og/rails-connection-pool-exhaustion.png',
		title: 'Rails Connection Pool Exhaustion: Fixing ActiveRecord::ConnectionTimeoutError',
		topic: DB, accent: 'cyan', layout: 'split', motif: 'threadPool',
		data: { threads: 10, pool: 5, timeout: '5s' },
	},
	{
		slug: 'rails-deadlock-activerecord',
		out: 'og/rails-deadlock-activerecord.png',
		title: 'Fixing Rails Deadlocks: ActiveRecord::Deadlocked (40P01) in Production',
		topic: DB, accent: 'emerald', layout: 'band', motif: 'logPanel',
		data: {
			lines: [
				'ERROR:  deadlock detected',
				'Process 18321 waits for ShareLock on transaction 4412; blocked by process 18344.',
				'Process 18344 waits for ShareLock on transaction 4410; blocked by process 18321.',
			],
			highlight: { 'deadlock detected': 'e', 'ERROR:': 'f', 18321: 'a', 18344: 'b' },
		},
	},
	{
		slug: 'postgres-lock-modes-rails',
		out: 'og/postgres-lock-modes-rails.png',
		title: 'Postgres Lock Modes in Rails: FOR\u00a0UPDATE vs FOR\u00a0SHARE vs Advisory',
		topic: DB, accent: 'emerald', layout: 'split', motif: 'conflictMatrix',
		data: { ...ROW_LOCKS, caption: 'requested vs held row lock', left: 700 },
	},
	{
		slug: 'find-blocking-queries-postgres-pg-locks',
		out: 'og/find-blocking-queries-postgres-pg-locks.png',
		title: 'Find Blocking Queries in Postgres with pg_locks (Rails)',
		topic: DB, accent: 'cyan', layout: 'band', motif: 'resultTable',
		data: {
			columns: ['locktype', 'transactionid', 'mode', 'granted', 'pid'],
			rows: [
				{ cells: ['transactionid', '4410', 'ExclusiveLock', 't', '18321'] },
				{ cells: ['transactionid', '4410', 'ShareLock', 'f', '18344'], hot: true },
			],
		},
	},
	{
		slug: 'how-solid-queue-works',
		out: 'og/how-solid-queue-works.png',
		title: 'How Solid Queue Works Under the Hood (Rails 8)',
		topic: JOBS, accent: 'amber', layout: 'split', motif: 'skipLocked',
		data: {
			table: 'solid_queue_ready_executions',
			rows: [
				{ id: 'job_id 4101', state: 'locked', label: 'locked by worker 1' },
				{ id: 'job_id 4102', state: 'locked', label: 'locked by worker 2' },
				{ id: 'job_id 4103', state: 'locked', label: 'locked by worker 3' },
				{ id: 'job_id 4104', state: 'claimed', label: 'claimed by worker 4' },
				{ id: 'job_id 4105', state: 'ready', label: 'ready' },
				{ id: 'job_id 4106', state: 'ready', label: 'ready' },
			],
			caption: 'FOR UPDATE SKIP LOCKED',
		},
	},
	{
		slug: 'sidekiq-job-runs-twice-at-least-once-delivery',
		out: 'og/sidekiq-job-runs-twice-at-least-once-delivery.png',
		title: 'Why Your Sidekiq Job Runs Twice (At-Least-Once Delivery Explained)',
		topic: JOBS, accent: 'coral', layout: 'band', motif: 'twoRuns',
		data: { jid: 'jid 9f2c41e07ab3', effect: 'charge_card', kill: 'deploy: TERM' },
	},
	{
		slug: 'sidekiq-retry-strategy-transient-vs-permanent-failures',
		out: 'og/sidekiq-retry-strategy.png',
		title: 'Sidekiq Retry Strategy: Transient vs Permanent Failures',
		topic: JOBS, accent: 'amber', layout: 'split', motif: 'retryBars',
		data: { formula: 'retry_count**4 + 15', note: '25 default retries, about three weeks' },
	},
	{
		slug: 'why-background-jobs-are-slow',
		out: 'og/why-background-jobs-are-slow.png',
		title: 'Why Your Rails Background Jobs Are Slow: Queue Latency vs. Execution Time',
		topic: JOBS, accent: 'coral', layout: 'band-top', motif: 'latencyHeatmap',
		data: {
			title: 'Sidekiq::Queue#latency over time',
			queues: [
				{ name: 'default', label: '0.4s', peak: 0.6, series: (i) => 0.35 + 0.25 * Math.abs(Math.sin(i * 1.7)) },
				// The backlog builds once arrivals outpace the workers, ending at the article's 612.0s.
				{ name: 'mailers', label: '612.0s', peak: 612, series: (i, n) => (i < 9 ? 0.4 + 0.2 * Math.abs(Math.sin(i * 2.3)) : 612 * ((i - 8) / (n - 9)) ** 1.15) },
			],
		},
	},
	{
		slug: 'solid-queue-vs-sidekiq',
		out: 'og/solid-queue-vs-sidekiq.png',
		title: 'Solid Queue vs Sidekiq: How to Actually Decide (Rails 8)',
		topic: JOBS, accent: 'coral', accent2: 'amber', layout: 'mirror', motif: 'pushPoll',
		data: {
			events: [0.04, 0.17, 0.235, 0.38, 0.52, 0.565, 0.71, 0.86],
			poll: 0.1,
			lanes: [
				{ name: 'Sidekiq', note: 'Redis push', mode: 'push' },
				{ name: 'Solid Queue', note: 'polls every 0.1s', mode: 'poll' },
			],
		},
	},
	{
		slug: 'idempotent-ai-workers-rails',
		out: 'og/idempotent-ai-workers-rails.png',
		title: 'Designing Idempotent Background Workers for LLM Calls in Rails',
		topic: JOBS, accent: 'violet', layout: 'split', motif: 'codePanel', titleMax: 66,
		data: {
			keywords: ['def', 'return', 'if', 'end'],
			hot: 4,
			lines: [
				'def perform(ticket_id)',
				'  ticket = Ticket.find(ticket_id)',
				'',
				'  # Idempotency gate: a retry is a no-op',
				'  return if ticket.completed?',
				'',
				'  result = Ai::TriageService',
				'    .new(ticket).call',
				'  ticket.update!(status: :completed, ...)',
				'end',
			],
		},
	},
	// ----------------------------------------------------------- site default
	{
		slug: 'default',
		out: 'og-default.png',
		title: 'Reliability engineering for Rails and AI backends.',
		topic: 'Sidekiq · Solid Queue · Postgres · AI backends', accent: 'ruby', layout: 'split-wide', motif: 'bigMark', titleMax: 76,
	},
	// ---------------------------------------------------------------- tools
	{
		slug: 'tools/postgres-lock-modes',
		out: 'og/tools/postgres-lock-modes.png',
		title: 'Postgres Lock Mode Lookup',
		topic: 'Free tool · Postgres & ActiveRecord', accent: 'cyan', layout: 'split', motif: 'conflictMatrix', titleMax: 80,
		data: { ...TABLE_LOCKS, cell: 27, gap: 5, labelSize: 13, labelWidth: 186, caption: 'requested vs held table lock', left: 692 },
	},
	{
		slug: 'tools/postgres-deadlock-analyzer',
		out: 'og/tools/postgres-deadlock-analyzer.png',
		title: 'Postgres Deadlock Analyzer',
		topic: 'Free tool · Postgres & ActiveRecord', accent: 'emerald', layout: 'mirror', motif: 'waitCycle', titleMax: 80,
		data: { a: '18321', b: '18344', lock: 'ShareLock', code: '40P01' },
	},
	{
		slug: 'tools/sidekiq-retry-calculator',
		out: 'og/tools/sidekiq-retry-calculator.png',
		title: 'Sidekiq Retry Schedule Calculator',
		topic: 'Free tool · Jobs & Queues', accent: 'amber', layout: 'band', motif: 'retryAxis',
		data: { ticks: [[60, '1 min'], [3600, '1 hour'], [86400, '1 day'], [7 * 86400, '1 week']] },
	},
	{
		slug: 'tools/job-queue-capacity-calculator',
		out: 'og/tools/job-queue-capacity-calculator.png',
		title: 'Job Queue Capacity Calculator',
		topic: 'Free tool · Jobs & Queues', accent: 'coral', layout: 'split', motif: 'waitCurve', titleMax: 80,
		data: { mark: 0.8 },
	},
	{
		slug: 'tools/cron-expression-explainer',
		out: 'og/tools/cron-expression-explainer.png',
		title: 'Cron Expression Explainer & recurring.yml Generator',
		topic: 'Free tool · Time & IDs', accent: 'lime', layout: 'band', motif: 'cronWeek',
		data: {
			fields: ['0', '9', '*', '*', '1-5'],
			names: ['minute', 'hour', 'day', 'month', 'weekday'],
			days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
			on: [1, 1, 1, 1, 1, 0, 0],
			time: '09:00',
		},
	},
];
