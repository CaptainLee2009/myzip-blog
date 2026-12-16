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
	source: 'live' | 'fallback';
	syncedAt: string;
}

const DEFAULT_API_BASE = 'https://api.my.zip';
const FETCH_TIMEOUT_MS = 6000;

function getApiBase(): string {
	const override = typeof process !== 'undefined' ? process.env?.MYZIP_API_BASE?.trim() : '';
	return (override || DEFAULT_API_BASE).replace(/\/+$/, '');
}

/**
 * Verified static fallback inventory (from live prod Firestore) so Astro SSG
 * builds never fail if api.my.zip is unreachable during offline/local builds.
 */
const FALLBACK_EVENTS: Record<string, LiveEventItem[]> = {
	'94107': [
		{
			id: 'cur_20261215_dogpatch_hub_hubcraft',
			title: 'HubCraft: December Maker Meetup',
			venueName: 'Dogpatch Hub',
			venueAddress: '1278 Minnesota St, San Francisco, CA 94107',
			startsAt: '2026-12-16T02:00:00Z',
			endsAt: '2026-12-16T04:00:00Z',
			isFree: true,
			eventTag: 'meetup',
			zipCode: '94107',
		},
		{
			id: 'cur_20261215_msp_miguel_novelo_open_studio',
			title: 'Open Studio & Conversation with Miguel Novelo (Emerging Tech & Interactive Media)',
			venueName: 'Minnesota Street Project Foundation Exhibition Warehouse',
			venueAddress: '1201 Minnesota St, San Francisco, CA 94107',
			startsAt: '2026-12-16T02:00:00Z',
			endsAt: '2026-12-16T04:00:00Z',
			isFree: true,
			eventTag: 'meetup',
			zipCode: '94107',
		},
		{
			id: 'cur_20261216_mcd_haebaragi_workshop_jun_yang',
			title: 'Haebaragi Workshop with Artist Jun Yang',
			venueName: 'Museum of Craft and Design',
			venueAddress: '2569 3rd St, San Francisco, CA 94107',
			startsAt: '2026-12-17T01:00:00Z',
			endsAt: '2026-12-17T03:00:00Z',
			isFree: false,
			eventTag: 'community',
			zipCode: '94107',
		},
		{
			id: 'cur_20261217_dogpatch_run_club_waterfront',
			title: 'Dogpatch Run Club: Weekly Waterfront Social Run',
			venueName: 'Dogpatch YMCA / Crane Cove Park',
			venueAddress: '19th St & Illinois St, San Francisco, CA 94107',
			startsAt: '2026-12-18T02:30:00Z',
			endsAt: '2026-12-18T04:00:00Z',
			isFree: true,
			eventTag: 'sports',
			zipCode: '94107',
		},
		{
			id: 'cur_20261218_playground_twisted_holiday_closing',
			title: "PlayGround's Twisted Holiday Festival (Closing Weekend)",
			venueName: 'Potrero Stage',
			venueAddress: '1695 18th St, San Francisco, CA 94107',
			startsAt: '2026-12-19T03:00:00Z',
			endsAt: '2026-12-19T06:00:00Z',
			isFree: true,
			eventTag: 'community',
			zipCode: '94107',
		},
		{
			id: 'cur_20261219_vermont_greenway_native_planting',
			title: 'Vermont Greenway & Eco-Patch Native Planting Workday',
			venueName: 'Vermont Greenway & Eco-Patch',
			venueAddress: 'Vermont St, San Francisco, CA 94107',
			startsAt: '2026-12-19T18:00:00Z',
			endsAt: '2026-12-19T22:00:00Z',
			isFree: true,
			eventTag: 'community',
			zipCode: '94107',
		},
		{
			id: 'cur_20261219_bottom_of_the_hill_home_for_holidays',
			title: 'Home for the Holidays: Like Roses, Kiss the Scientist & Ikana',
			venueName: 'Bottom of the Hill',
			venueAddress: '1233 17th St, San Francisco, CA 94107',
			startsAt: '2026-12-20T03:00:00Z',
			isFree: false,
			eventTag: 'music',
			zipCode: '94107',
		},
	],
	'94102': [
		{
			id: 'cur_20261216_hotc_farmers_market_midweek',
			title: "Heart of the City Farmers' Market (Midweek Winter Market)",
			venueName: 'Fulton Plaza (Civic Center)',
			venueAddress: 'Fulton St & Larkin St, San Francisco, CA 94102',
			startsAt: '2026-12-16T15:00:00Z',
			endsAt: '2026-12-17T00:00:00Z',
			isFree: true,
			eventTag: 'community',
			zipCode: '94102',
		},
		{
			id: 'cur_20261217_bill_graham_victoria_monet',
			title: 'Victoria Monét: Frequency Of Love Tour (Civic Center Concert & Crowd Heads-Up)',
			venueName: 'Bill Graham Civic Auditorium',
			venueAddress: '99 Grove St, San Francisco, CA 94102',
			startsAt: '2026-12-18T04:00:00Z',
			isFree: false,
			eventTag: 'music',
			zipCode: '94102',
		},
		{
			id: 'cur_20261218_sfsymphony_elf_in_concert',
			title: 'Elf in Concert with the San Francisco Symphony',
			venueName: 'Davies Symphony Hall',
			venueAddress: '201 Van Ness Ave, San Francisco, CA 94102',
			startsAt: '2026-12-19T03:30:00Z',
			endsAt: '2026-12-19T05:30:00Z',
			isFree: false,
			eventTag: 'family',
			zipCode: '94102',
		},
		{
			id: 'cur_20261219_hvna_cleanup_farmers_market',
			title: "Hayes Valley Farmers' Market & Weekly HVNA Cleanup",
			venueName: 'Gambit Lounge (581 Hayes St) & Hayes Promenade (450 Hayes St)',
			venueAddress: '450 Hayes St, San Francisco, CA 94102',
			startsAt: '2026-12-19T18:00:00Z',
			endsAt: '2026-12-19T22:00:00Z',
			isFree: true,
			eventTag: 'community',
			zipCode: '94102',
		},
		{
			id: 'cur_20261220_asian_art_museum_sundays',
			title: 'Sundays at the Asian Art Museum: Mahjong, Korean Bojagi Workshop & Exhibition Tours',
			venueName: 'Asian Art Museum',
			venueAddress: '200 Larkin St, San Francisco, CA 94102',
			startsAt: '2026-12-20T18:00:00Z',
			endsAt: '2026-12-21T00:00:00Z',
			isFree: false,
			eventTag: 'family',
			zipCode: '94102',
		},
	],
};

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

function normalizeAndSort(items: LiveEventItem[], limit: number, nowMs: number): LiveEventItem[] {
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

				const normalized = normalizeAndSort(mapped, limit, nowMs);
				if (normalized.length > 0) {
					return { events: normalized, source: 'live', syncedAt };
				}
			}
		} else {
			await res.body?.cancel().catch(() => {});
		}
	} catch {
		// Fall through to verified static fallback when offline or API unreachable at build time
	} finally {
		clearTimeout(timer);
	}

	const fallbackList = FALLBACK_EVENTS[zip] ?? [];
	return {
		events: normalizeAndSort(fallbackList, limit, nowMs),
		source: 'fallback',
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
