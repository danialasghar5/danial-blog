// The fixed-scope consulting offers. One source for /services/ (the offer
// cards and the Service JSON-LD) and the homepage hire card, so a price is
// never typed twice. `price` is shown as "Starting at …" / "from …"; an empty
// string hides it (no placeholder prices ever ship).
export interface Offer {
	name: string;
	price: string;
	summary: string;
	includes: string[];
}

export const offers: Offer[] = [
	{
		name: 'Background Job Reliability Audit',
		price: '$1,000',
		summary:
			'Why your jobs run twice, lose data, or pile up — diagnosed against your real code, with a prioritized remediation plan. Fixed scope, delivered in one week.',
		includes: [
			'Idempotency & duplicate-execution review',
			'Retry, backoff & dead-set strategy',
			'Prioritized, code-level fix plan',
		],
	},
	{
		name: 'Sidekiq / Solid Queue Scaling & Tuning',
		price: '$2,000',
		summary:
			'Throughput, queue latency, connection-pool exhaustion, and retry-storm remediation for production queues under real load.',
		includes: [
			'Worker/thread & connection-pool sizing',
			'Queue latency vs execution-time diagnosis',
			'Backend selection & migration guidance',
		],
	},
	{
		name: 'Postgres Concurrency & Lock Review',
		price: '$3,000',
		summary: 'Race conditions, locking, and deadlocks — found and fixed before they corrupt data.',
		includes: [
			'Race-condition & locking audit',
			'Transaction isolation & deadlock analysis',
			'Safe-concurrency patterns for your schema',
		],
	},
];
