export interface LiveEventItem {
	id: string;
	title: string;
	venueName: string;
	venueAddress: string;
	startsAt: string;
	endsAt?: string;
	isFree: boolean;
	eventTag?: string;
	zipCode: string;
}

export interface LiveEventsResult {
	events: LiveEventItem[];
	source: 'live' | 'empty';
	syncedAt: string;
}

const DEFAULT_API_BASE = 'https://api.my.zip';
const FETCH_TIMEOUT_MS = 6000;

function getApiBase(): string {
	const override = typeof process !== 'undefined' ? process.env?.MYZIP_API_BASE?.trim() : '';
	return (override || DEFAULT_API_BASE).replace(/\/+$/, '');
}

interface RawApiPost {
	id?: string;
	title?: string;
	content?: string;
	zipCode?: string;
	startsAt?: string;
	endsAt?: string | null;
	isFree?: boolean;
	eventTag?: string;
	cancelled?: boolean;
	venue?: {
		name?: string;
		address?: string;
	} | null;
}

interface RawUpcomingResponse {
	events?: RawApiPost[];
	fallback?: boolean;
}

function isStillUpcoming(item: LiveEventItem, nowMs: number): boolean {
	const startMs = Date.parse(item.startsAt);
	if (Number.isNaN(startMs)) return false;
	const endMs = item.endsAt ? Date.parse(item.endsAt) : startMs + 2 * 60 * 60 * 1000;
	return (Number.isNaN(endMs) ? startMs + 2 * 60 * 60 * 1000 : endMs) > nowMs;
}

export function normalizeAndSortEvents(items: LiveEventItem[], limit: number, nowMs: number): LiveEventItem[] {
	const seen = new Set<string>();
	const filtered: LiveEventItem[] = [];

	for (const item of items) {
		if (!item.id || !item.title || seen.has(item.id)) continue;
		if (!isStillUpcoming(item, nowMs)) continue;
		seen.add(item.id);
		filtered.push(item);
	}

	filtered.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
	return filtered.slice(0, limit);
}

export async function fetchUpcomingEvents(
	zip: string,
	limit = 8,
	nowMsOverride?: number,
): Promise<LiveEventsResult> {
	const now = typeof nowMsOverride === 'number' ? new Date(nowMsOverride) : new Date();
	const nowMs = now.getTime();
	const syncedAt = now.toISOString();

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

	try {
		const url = `${getApiBase()}/api/v1/events/upcoming?zipCode=${encodeURIComponent(zip)}&countryCode=us`;
		const res = await fetch(url, {
			headers: { Accept: 'application/json' },
			signal: controller.signal,
		});

		if (res.ok) {
			const data = (await res.json()) as RawUpcomingResponse;
			if (Array.isArray(data.events) && data.events.length > 0 && !data.fallback) {
				const mapped: LiveEventItem[] = data.events
					.filter((raw) => raw && !raw.cancelled && raw.id && raw.startsAt)
					.map((raw) => ({
						id: String(raw.id),
						title: String(raw.title || (raw.content || '').split('\n')[0] || 'Neighborhood Event').trim(),
						venueName: String(raw.venue?.name || '').trim(),
						venueAddress: String(raw.venue?.address || '').trim(),
						startsAt: String(raw.startsAt),
						endsAt: raw.endsAt ? String(raw.endsAt) : undefined,
						isFree: Boolean(raw.isFree),
						eventTag: raw.eventTag ? String(raw.eventTag) : undefined,
						zipCode: String(raw.zipCode || zip),
					}));

				const normalized = normalizeAndSortEvents(mapped, limit, nowMs);
				if (normalized.length > 0) {
					return { events: normalized, source: 'live', syncedAt };
				}
			}
		} else {
			await res.body?.cancel().catch(() => {});
		}
	} catch {
		// Never serve expired hardcoded fallback events when API is unreachable or empty
	} finally {
		clearTimeout(timer);
	}

	return {
		events: [],
		source: 'empty',
		syncedAt,
	};
}

export function formatEventWhen(startsAt: string, endsAt?: string): string {
	const start = new Date(startsAt);
	if (Number.isNaN(start.getTime())) return '';

	const datePart = new Intl.DateTimeFormat('en-US', {
		weekday: 'short',
		month: 'short',
		day: 'numeric',
		timeZone: 'America/Los_Angeles',
	}).format(start);

	const startTime = new Intl.DateTimeFormat('en-US', {
		hour: 'numeric',
		minute: '2-digit',
		timeZone: 'America/Los_Angeles',
	}).format(start);

	if (endsAt) {
		const end = new Date(endsAt);
		if (!Number.isNaN(end.getTime())) {
			const endTime = new Intl.DateTimeFormat('en-US', {
				hour: 'numeric',
				minute: '2-digit',
				timeZone: 'America/Los_Angeles',
			}).format(end);
			return `${datePart} · ${startTime}–${endTime} PT`;
		}
	}

	return `${datePart} · ${startTime} PT`;
}

export function formatSyncDate(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	return new Intl.DateTimeFormat('en-US', {
		month: 'short',
		day: 'numeric',
		year: 'numeric',
		timeZone: 'America/Los_Angeles',
	}).format(d);
}
