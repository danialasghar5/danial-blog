// Build-time Ruby/Rails news shared by the docked news line (NewsTicker, in the
// topic sub-bar) and the static list the homepage rail shows on narrow screens
// (NewsList). One fetch per build: the promise is cached at module scope.
import fallback from '../data/ruby-news-fallback.json';
import { fetchNews } from './ruby-news.js';

export type NewsItem = { source: string; title: string; url: string; date: string };

let cached: Promise<NewsItem[]> | undefined;

/** Items from the two official feeds, or the committed fallback when the build is offline. */
export function newsItems(): Promise<NewsItem[]> {
	cached ??= fetchNews(fetch, { timeoutMs: 4000 })
		.catch(() => [] as NewsItem[])
		.then((live: NewsItem[]) => (live.length >= 3 ? live : (fallback.items as NewsItem[])));
	return cached;
}

export const newsDay = (iso: string): string =>
	new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(iso));
