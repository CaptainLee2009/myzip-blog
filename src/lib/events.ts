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
			id: 'cur_20261202_sfmcd_jb_blunk_screening',
			title: 'JB Blunk Film Screening + Talk',
			venueName: 'Museum of Craft and Design',
			venueAddress: '2569 3rd St, San Francisco, CA 94107',
			startsAt: '2026-12-03T01:00:00Z',
			isFree: false,
			eventTag: 'arts',
			zipCode: '94107',
		},
		{
			id: 'cur_56190533a8916b27',
			title: 'Omarchy SF Meetup @ Cloudflare',
			venueName: 'Cloudflare',
			venueAddress: '101 Townsend St, San Francisco, CA 94107',
			startsAt: '2026-12-03T01:00:00Z',
			isFree: true,
			eventTag: 'tech',
			zipCode: '94107',
		},
		{
			id: 'cur_20261203_sfmcd_free_first_thursday',
			title: 'Free First Thursday at Museum of Craft and Design (OBJECTS: USA)',
			venueName: 'Museum of Craft and Design',
			venueAddress: '2569 3rd St, San Francisco, CA 94107',
			startsAt: '2026-12-03T20:00:00Z',
			endsAt: '2026-12-04T01:00:00Z',
			isFree: true,
			eventTag: 'community',
			zipCode: '94107',
		},
		{
			id: 'cur_20261204_playground_twisted_holiday',
			title: "PlayGround's Twisted Holiday Festival (Opening Night)",
			venueName: 'Potrero Stage',
			venueAddress: '1695 18th St, San Francisco, CA 94107',
			startsAt: '2026-12-05T03:00:00Z',
			isFree: false,
			eventTag: 'arts',
			zipCode: '94107',
		},
		{
			id: 'cur_efa11b688bf1bddf',
			title: 'ITCHATHON @ European Startup Embassy',
			venueName: 'European Startup Embassy',
			venueAddress: '461 Bryant St, San Francisco, CA 94107',
			startsAt: '2026-12-05T18:00:00Z',
			isFree: true,
			eventTag: 'tech',
			zipCode: '94107',
		},
		{
			id: 'cur_20261208_agentic_ai_year_in_review',
			title: 'Agentic AI Year in Review @ GitHub',
			venueName: 'GitHub',
			venueAddress: '275 Brannan St, San Francisco, CA 94107',
			startsAt: '2026-12-09T01:00:00Z',
			isFree: true,
			eventTag: 'tech',
			zipCode: '94107',
		},
		{
			id: 'cur_20261208_agentic_ai_software_factory',
			title: 'Agentic AI: Software Factory Engineering @ Bright Data',
			venueName: 'Bright Data',
			venueAddress: '625 2nd St, San Francisco, CA 94107',
			startsAt: '2026-12-09T01:00:00Z',
			isFree: true,
			eventTag: 'tech',
			zipCode: '94107',
		},
		{
			id: 'cur_20261212_dogpatch_holiday_market',
			title: 'Dogpatch Holiday Market 2026 + Free MCD Winter Weekend',
			venueName: '22nd Street & Museum of Craft and Design',
			venueAddress: '22nd St between Illinois & Indiana St, San Francisco, CA 94107',
			startsAt: '2026-12-12T19:00:00Z',
			endsAt: '2026-12-13T01:00:00Z',
			isFree: true,
			eventTag: 'family',
			zipCode: '94107',
		},
		{
			id: 'cur_20261212_bottom_of_the_hill_hot_lunch',
			title: 'KALX Presents: Hot Lunch, Drunk Horse & Hightower',
			venueName: 'Bottom of the Hill',
			venueAddress: '1233 17th St, San Francisco, CA 94107',
			startsAt: '2026-12-13T04:00:00Z',
			isFree: false,
			eventTag: 'music',
			zipCode: '94107',
		},
		{
			id: 'cur_20261213_bottom_of_the_hill_merry_mexmas',
			title: 'Merry Mex-mas 2026: El Vez & the Centuries, Rip Room & Sid Presley',
			venueName: 'Bottom of the Hill',
			venueAddress: '1233 17th St, San Francisco, CA 94107',
			startsAt: '2026-12-14T04:00:00Z',
			isFree: false,
			eventTag: 'music',
			zipCode: '94107',
		},
	],
	'94102': [
		{
			id: 'cur_20261130_creative_machines_ai',
			title: 'Creative Machines: AI, Art, & Us',
			venueName: '198 McAllister St',
			venueAddress: '198 McAllister St, San Francisco, CA 94102',
			startsAt: '2026-12-01T01:00:00Z',
			isFree: true,
			eventTag: 'tech',
			zipCode: '94102',
		},
		{
			id: 'cur_e2013f5a519106dd',
			title: 'Civic Center Plaza Tree Lighting',
			venueName: 'Civic Center Plaza',
			venueAddress: '335 McAllister St, San Francisco, CA 94102',
			startsAt: '2026-12-03T00:00:00Z',
			endsAt: '2026-12-03T03:00:00Z',
			isFree: true,
			eventTag: 'community',
			zipCode: '94102',
		},
		{
			id: 'cur_235da871d9e2ca7c',
			title: 'Asian Art Museum: Mahjong & Mocktails Night',
			venueName: 'Asian Art Museum',
			venueAddress: '200 Larkin St, San Francisco, CA 94102',
			startsAt: '2026-12-04T01:00:00Z',
			endsAt: '2026-12-04T04:00:00Z',
			isFree: false,
			eventTag: 'community',
			zipCode: '94102',
		},
		{
			id: 'cur_20261203_ai_tinkerers_agent_infra',
			title: 'AI Tinkerers SF: Agent Infrastructure Night',
			venueName: 'Omnara HQ',
			venueAddress: '466 Geary St, San Francisco, CA 94102',
			startsAt: '2026-12-04T02:00:00Z',
			isFree: true,
			eventTag: 'tech',
			zipCode: '94102',
		},
		{
			id: 'cur_20261204_hayes_valley_holiday_stroll',
			title: 'Hayes Valley 36th Annual Holiday Stroll',
			venueName: 'Hayes Street & Octavia Promenade',
			venueAddress: 'Hayes St & Octavia St, San Francisco, CA 94102',
			startsAt: '2026-12-05T01:00:00Z',
			endsAt: '2026-12-05T04:00:00Z',
			isFree: true,
			eventTag: 'community',
			zipCode: '94102',
		},
		{
			id: 'cur_20261205_hayes_valley_farmers_market',
			title: "Hayes Valley Saturday Farmers' Market",
			venueName: "Hayes Valley Farmers' Market",
			venueAddress: '450 Hayes St, San Francisco, CA 94102',
			startsAt: '2026-12-05T18:00:00Z',
			endsAt: '2026-12-05T22:00:00Z',
			isFree: true,
			eventTag: 'community',
			zipCode: '94102',
		},
		{
			id: 'cur_20261207_commons_builders_night',
			title: 'Builders Night @ The Commons SF',
			venueName: 'The Commons SF',
			venueAddress: '550 & 540 Laguna St, San Francisco, CA 94102',
			startsAt: '2026-12-08T02:30:00Z',
			endsAt: '2026-12-08T05:00:00Z',
			isFree: true,
			eventTag: 'meetup',
			zipCode: '94102',
		},
		{
			id: 'cur_20261209_sfpl_awake_floating_city_book_club',
			title: 'One City One Book Club: Susanna Kwan\'s "Awake in the Floating City"',
			venueName: 'San Francisco Public Library — Main Library',
			venueAddress: '100 Larkin St, San Francisco, CA 94102',
			startsAt: '2026-12-10T02:00:00Z',
			endsAt: '2026-12-10T03:00:00Z',
			isFree: true,
			eventTag: 'community',
			zipCode: '94102',
		},
		{
			id: 'cur_20261209_orpheum_the_outsiders_opening',
			title: 'The Outsiders (SF Opening Night at the Orpheum)',
			venueName: 'Orpheum Theatre',
			venueAddress: '1192 Market St, San Francisco, CA 94102',
			startsAt: '2026-12-10T03:30:00Z',
			endsAt: '2026-12-10T06:00:00Z',
			isFree: false,
			eventTag: 'community',
			zipCode: '94102',
		},
		{
			id: 'cur_20261213_sfpl_susanna_kwan_conversation',
			title: 'Susanna Kwan in Conversation with Becca Prowda (One City One Book)',
			venueName: 'San Francisco Public Library — Main Library (Koret Auditorium)',
			venueAddress: '100 Larkin St, San Francisco, CA 94102',
			startsAt: '2026-12-13T22:00:00Z',
			endsAt: '2026-12-13T23:30:00Z',
			isFree: true,
			eventTag: 'community',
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

export async function fetchUpcomingEvents(zip: string, limit = 8): Promise<LiveEventsResult> {
	const now = new Date();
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
