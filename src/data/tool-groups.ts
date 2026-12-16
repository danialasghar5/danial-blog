// Tool groups: the category filters, header-menu columns and (gated) group pages
// for the Developer Tools Hub. Single source of truth — TOOLS_ROADMAP.md §5.2.
//
// A group page (/tools/<id>/) is generated only when the group has >= 3 live
// tools AND a non-empty `intro` (zero dead UI; TOOLS_ROADMAP.md §5.3, §12.3).

export const GROUP_IDS = ['jobs', 'postgres', 'rails', 'ai', 'data', 'encoding', 'time', 'code', 'http', 'infra'] as const;
export type GroupId = (typeof GROUP_IDS)[number];

export type MenuColumn = 'Jobs & Queues' | 'Postgres' | 'Rails & AI' | 'Developer utilities';

export interface ToolGroup {
	id: GroupId;
	label: string;
	tier: 'signature' | 'utility';
	menuColumn: MenuColumn;
	order: number;
	/** Search-result <title> for /tools/<id>/ (50–60 chars); falls back to `<label> Tools | Danial Asghar`. */
	seoTitle?: string;
	/** Original intro paragraphs (plain text) + meta description for the group page.
	 *  Both are required before /tools/<id>/ can be generated. */
	intro?: string[];
	description?: string;
}

export const TOOL_GROUPS: ToolGroup[] = [
	{
		id: 'jobs',
		seoTitle: 'Sidekiq & Background Job Tools: Retries, Queues, Memory',
		label: 'Jobs & Queues',
		tier: 'signature',
		menuColumn: 'Jobs & Queues',
		order: 1,
		description:
			'Background job tools for Rails teams: retry schedules, jitter, queue capacity and Sidekiq memory sizing, from your own numbers. Runs in your browser.',
		intro: [
			'Background job problems rarely announce themselves. A queue that keeps up at noon falls behind during the nightly import, a short outage turns into a wave of retries that all land in the same second, and a worker that looked healthy is killed for memory at three in the morning.',
			'These tools start from numbers you already have: your retry settings, arrival rate, job duration and memory per process. They show when each retry fires, how long jobs wait, and how many processes and threads a container can hold, with the Sidekiq or Active Job configuration to match. Everything runs in this tab; nothing you enter is sent anywhere.',
		],
	},
	{
		id: 'postgres',
		seoTitle: 'Postgres & ActiveRecord Tools: Deadlocks, Locks, Pools',
		label: 'Postgres & ActiveRecord',
		tier: 'signature',
		menuColumn: 'Postgres',
		order: 2,
		description:
			'Postgres tools for Rails teams: read a deadlock report, see the lock a statement or migration takes, and size your connection pool. Runs in your browser.',
		intro: [
			'Most Postgres incidents in a Rails app are not about slow queries. They are about waiting: a migration queued for a lock behind a long report, two transactions updating the same rows in opposite order, a pool with fewer connections than the threads asking for them.',
			'These tools answer those questions directly. Paste the error you were handed, or the statement you are about to run, and see which lock is involved, who is waiting for whom, and what to change. Everything runs in this tab; nothing you paste is sent anywhere.',
		],
	},
	{ id: 'rails', label: 'Rails Runtime', tier: 'signature', menuColumn: 'Rails & AI', order: 3 },
	{ id: 'ai', label: 'AI Backends', tier: 'signature', menuColumn: 'Rails & AI', order: 4 },
	{ id: 'data', label: 'Data Formats', tier: 'utility', menuColumn: 'Developer utilities', order: 5 },
	{ id: 'encoding', label: 'Encoding & Security', tier: 'utility', menuColumn: 'Developer utilities', order: 6 },
	{
		id: 'time',
		seoTitle: 'Cron, Unix Timestamp & UUID/ULID Tools — Danial Asghar',
		label: 'Time & IDs',
		tier: 'utility',
		menuColumn: 'Developer utilities',
		order: 7,
		description:
			'Time and ID tools for developers: read cron schedules, convert Unix timestamps across zones, and generate or decode UUIDs and ULIDs. Runs in your browser.',
		intro: [
			'Time bugs hide in units and zones. Sidekiq 7 stores enqueued_at in float seconds and Sidekiq 8 in milliseconds, a log prints UTC while the dashboard shows local time, and a cron line set for 5 AM runs at a different hour once the clocks change. IDs carry time too: a UUIDv7 or a ULID records the millisecond it was made.',
			'These tools start from the value in front of you: a cron expression, an epoch number, an ISO 8601 date, a UUID or a ULID. They show when it runs, which instant it is in any time zone, and what an ID encodes, with the Ruby or Rails code to match. Everything runs in this tab; nothing you enter is sent anywhere.',
		],
	},
	{ id: 'code', label: 'Code & Text', tier: 'utility', menuColumn: 'Developer utilities', order: 8 },
	{ id: 'http', label: 'HTTP & Web', tier: 'utility', menuColumn: 'Developer utilities', order: 9 },
	{ id: 'infra', label: 'Infrastructure', tier: 'utility', menuColumn: 'Developer utilities', order: 10 },
];

export const groupById = (id: GroupId): ToolGroup => {
	const g = TOOL_GROUPS.find((x) => x.id === id);
	if (!g) throw new Error(`Unknown tool group: ${id}`);
	return g;
};

/** Service anchors on /services/ that signature-tool CTAs may point at. */
export const SERVICE_CTAS = {
	'jobs-audit': { label: 'Background Job Reliability Audit', href: '/services/' },
	scaling: { label: 'Sidekiq / Solid Queue Scaling & Tuning', href: '/services/' },
	'postgres-review': { label: 'Postgres Concurrency & Lock Review', href: '/services/' },
} as const;
export type ServiceCtaId = keyof typeof SERVICE_CTAS;

/** Tools with a hand-built static page under src/pages/tools/ (none since #10 moved onto ToolLayout). */
export const STATIC_TOOL_PAGES: readonly string[] = [];
