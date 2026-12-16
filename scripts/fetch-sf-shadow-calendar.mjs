#!/usr/bin/env node
/**
 * Reproducible DataSF + MyZip 94107/94102 Event Audit pipeline.
 *
 * Queries 4 live DataSF SODA JSON endpoints (data.sf.gov):
 *   - 86e8-rfem: Active Entertainment Permits (Entertainment Commission)
 *   - 8x25-yybr: Temporary Street Closures (SFMTA ISCOTT / Shared Spaces / Special Events)
 *   - g8m3-pdis: Registered Business Locations (Treasurer & Tax Collector)
 *   - jc98-7xvv: Analysis Neighborhoods to ZIP Code Crosswalk
 *
 * Joins them with MyZip's verified Nov 28 - Dec 14, 2026 event & venue audit,
 * writes src/data/shadow-calendar-94107-94102.json, and renders two 1200x630
 * SVG + PNG charts to public/charts/.
 *
 * Fails loudly (non-zero exit, zero fabricated fallback stats) on non-200 HTTP
 * status codes, HTTP 200 SODA error payloads, pagination truncation, or empty datasets.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

export const SODA_BASE = 'https://data.sf.gov/resource';
export const DATASETS = {
	entertainmentPermits: '86e8-rfem',
	streetClosures: '8x25-yybr',
	registeredBusinesses: 'g8m3-pdis',
	neighborhoodZipCrosswalk: 'jc98-7xvv',
};

export const TARGET_ZIPS = ['94107', '94102'];
export const CONTEXT_ZIPS = [
	'94107',
	'94102',
	'94103',
	'94104',
	'94105',
	'94108',
	'94109',
	'94110',
	'94111',
	'94114',
	'94115',
	'94117',
	'94124',
	'94133',
	'94158',
];

// Geographic bounding envelopes for target ZCTAs to reject upstream DataSF geocoding outliers
export const ZIP_BBOX = {
	'94107': { minLon: -122.4085, maxLon: -122.38, minLat: 37.748, maxLat: 37.7865 },
	'94102': { minLon: -122.4295, maxLon: -122.4055, minLat: 37.7715, maxLat: 37.7895 },
};

// Street-closure cases confirmed on the 94103 side of Market St that bleed into
// 94102 under point-kNN (verified via g8m3-pdis: all 12th St addresses south of
// Market are 94103 Mission, not 94102).
export const EXCLUDED_BORDER_CLOSURE_CASES = new Set(['1652902']);

export function isExcludedBorderClosure(row, assignedZip) {
	const caseNum = String(row?.case_num || '').trim();
	if (assignedZip === '94102' && EXCLUDED_BORDER_CLOSURE_CASES.has(caseNum)) {
		return true;
	}
	const street = String(row?.street || '').trim().toUpperCase();
	const locDesc = String(row?.loc_desc || '').trim().toUpperCase();
	if (assignedZip === '94102' && /^12TH ST\b/.test(street) && /MARKET/.test(locDesc)) {
		return true;
	}
	return false;
}

export function isInsideZipBbox(zip, lon, lat) {
	const box = ZIP_BBOX[zip];
	if (!box || !Number.isFinite(lon) || !Number.isFinite(lat)) return true;
	return lon >= box.minLon && lon <= box.maxLon && lat >= box.minLat && lat <= box.maxLat;
}

// 16th Street latitude cleanly divides North 94107 (SoMa / South Park / Brannan-Townsend-King)
// from South 94107 (Potrero Hill & Dogpatch, 17th-22nd St / Minnesota St).
export const LAT_94107_SPLIT = 37.7662;

// NAICS prefixes capturing software, computer systems design, cloud/data hosting, and R&D startups
export const TECH_NAICS_PREFIXES = ['5415', '5112', '5182', '5132', '5417'];

const CHART_FONT_STACK =
	'DejaVu Sans, Liberation Sans, Noto Sans CJK KR, Arial, Helvetica, sans-serif';

/**
 * Verified Nov 28 - Dec 14, 2026 live MyZip event audit (34 events: 14 in 94107, 20 in 94102).
 * Every ID, date, venue, and address reconciles 1:1 with VikiVault verified drops.
 */
export const VERIFIED_AUDIT_EVENTS = [
	// --- 94107 (14 verified live events: 6 North / 8 South) ---
	{
		id: 'cur_20261128_bottom_of_the_hill_inciters',
		title: 'The Inciters @ Bottom of the Hill',
		date: '2026-11-28',
		zip: '94107',
		zone94107: 'south',
		venueName: 'Bottom of the Hill',
		venueAddress: '1233 17th St, San Francisco, CA 94107',
		lat: 37.764927,
		category: 'music',
		onLuma: false,
		inCityPermits: true,
		isFree: false,
	},
	{
		id: 'cur_20261202_sfmcd_jb_blunk_screening',
		title: 'JB Blunk Film Screening + Talk',
		date: '2026-12-02',
		zip: '94107',
		zone94107: 'south',
		venueName: 'Museum of Craft and Design',
		venueAddress: '2569 3rd St, San Francisco, CA 94107',
		lat: 37.75702,
		category: 'arts',
		onLuma: false,
		inCityPermits: false,
		isFree: false,
	},
	{
		id: 'cur_56190533a8916b27',
		title: 'Omarchy SF Meetup @ Cloudflare',
		date: '2026-12-02',
		zip: '94107',
		zone94107: 'north',
		venueName: 'Cloudflare',
		venueAddress: '101 Townsend St, San Francisco, CA 94107',
		lat: 37.7802,
		category: 'tech',
		onLuma: true,
		inCityPermits: false,
		isFree: true,
	},
	{
		id: 'cur_20261203_sfmcd_free_first_thursday',
		title: 'Free First Thursday at Museum of Craft and Design (OBJECTS: USA)',
		date: '2026-12-03',
		zip: '94107',
		zone94107: 'south',
		venueName: 'Museum of Craft and Design',
		venueAddress: '2569 3rd St, San Francisco, CA 94107',
		lat: 37.75702,
		category: 'community',
		onLuma: false,
		inCityPermits: false,
		isFree: true,
	},
	{
		id: 'cur_20261204_playground_twisted_holiday',
		title: "PlayGround's Twisted Holiday Festival (Opening Night)",
		date: '2026-12-04',
		zip: '94107',
		zone94107: 'south',
		venueName: 'Potrero Stage',
		venueAddress: '1695 18th St, San Francisco, CA 94107',
		lat: 37.7627,
		category: 'arts',
		onLuma: false,
		inCityPermits: false,
		isFree: false,
	},
	{
		id: 'cur_efa11b688bf1bddf',
		title: 'ITCHATHON @ European Startup Embassy',
		date: '2026-12-05',
		zip: '94107',
		zone94107: 'north',
		venueName: 'European Startup Embassy',
		venueAddress: '461 Bryant St, San Francisco, CA 94107',
		lat: 37.7825,
		category: 'tech',
		onLuma: true,
		inCityPermits: false,
		isFree: true,
	},
	{
		id: 'cur_20261208_spc_post_training_harvey',
		title: 'SPC Post Training Forum: Fireside w/ Harvey CRO, Adam Sadovsky',
		date: '2026-12-08',
		zip: '94107',
		zone94107: 'north',
		venueName: 'South Park Commons',
		venueAddress: '380 Brannan St, San Francisco, CA 94107',
		lat: 37.7805,
		category: 'tech',
		onLuma: true,
		inCityPermits: false,
		isFree: true,
	},
	{
		id: 'cur_20261208_agentic_ai_year_in_review',
		title: 'Agentic AI Year in Review @ GitHub',
		date: '2026-12-08',
		zip: '94107',
		zone94107: 'north',
		venueName: 'GitHub',
		venueAddress: '275 Brannan St, San Francisco, CA 94107',
		lat: 37.7822,
		category: 'tech',
		onLuma: true,
		inCityPermits: false,
		isFree: true,
	},
	{
		id: 'cur_20261208_agentic_ai_software_factory',
		title: 'Agentic AI: Software Factory Engineering @ Bright Data',
		date: '2026-12-08',
		zip: '94107',
		zone94107: 'north',
		venueName: 'Bright Data / 625 2nd St Loft',
		venueAddress: '625 2nd St, San Francisco, CA 94107',
		lat: 37.7815,
		category: 'tech',
		onLuma: true,
		inCityPermits: false,
		isFree: true,
	},
	{
		id: 'cur_20261208_ai_tinkerers_cybersecurity',
		title: 'AI Tinkerers in Cybersecurity: Inaugural SF Meetup (Hosted by Casco)',
		date: '2026-12-08',
		zip: '94107',
		zone94107: 'north',
		venueName: 'Casco HQ',
		venueAddress: '670 5th St, San Francisco, CA 94107',
		lat: 37.7755,
		category: 'tech',
		onLuma: false,
		inCityPermits: false,
		isFree: true,
	},
	{
		id: 'cur_20261212_dogpatch_holiday_market',
		title: 'Dogpatch Holiday Market 2026 + Free MCD Winter Weekend',
		date: '2026-12-12',
		zip: '94107',
		zone94107: 'south',
		venueName: '22nd Street & Museum of Craft and Design',
		venueAddress: '22nd St between Illinois & Indiana St, San Francisco, CA 94107',
		lat: 37.7579,
		category: 'family',
		onLuma: false,
		inCityPermits: true,
		isFree: true,
	},
	{
		id: 'cur_20261212_dogpatch_hub_business_friction_ai',
		title: 'From Business Friction to AI Solution',
		date: '2026-12-12',
		zip: '94107',
		zone94107: 'south',
		venueName: 'Dogpatch Hub',
		venueAddress: '1278 Minnesota St, San Francisco, CA 94107',
		lat: 37.7542,
		category: 'tech',
		onLuma: false,
		inCityPermits: false,
		isFree: false,
	},
	{
		id: 'cur_20261212_bottom_of_the_hill_hot_lunch',
		title: 'KALX Presents: Hot Lunch, Drunk Horse & Hightower',
		date: '2026-12-12',
		zip: '94107',
		zone94107: 'south',
		venueName: 'Bottom of the Hill',
		venueAddress: '1233 17th St, San Francisco, CA 94107',
		lat: 37.764927,
		category: 'music',
		onLuma: false,
		inCityPermits: true,
		isFree: false,
	},
	{
		id: 'cur_20261213_bottom_of_the_hill_merry_mexmas',
		title: 'Merry Mex-mas 2026: El Vez & the Centuries, Rip Room & Sid Presley',
		date: '2026-12-13',
		zip: '94107',
		zone94107: 'south',
		venueName: 'Bottom of the Hill',
		venueAddress: '1233 17th St, San Francisco, CA 94107',
		lat: 37.764927,
		category: 'music',
		onLuma: false,
		inCityPermits: true,
		isFree: false,
	},

	// --- 94102 (20 verified live events across 3 layers) ---
	{
		id: 'audit_20261128_sfpl_xiangqi',
		title: 'Xiangqi Invitational @ SFPL Main Library',
		date: '2026-11-28',
		zip: '94102',
		layer94102: 'civic_and_cultural_anchors',
		venueName: 'San Francisco Public Library — Main Library',
		venueAddress: '100 Larkin St, San Francisco, CA 94102',
		category: 'community',
		onLuma: false,
		inCityPermits: false,
		isFree: true,
	},
	{
		id: 'audit_20261128_sfsymphony_hook_live',
		title: 'SF Symphony: Hook Live in Concert',
		date: '2026-11-28',
		zip: '94102',
		layer94102: 'civic_and_cultural_anchors',
		venueName: 'Davies Symphony Hall',
		venueAddress: '201 Van Ness Ave, San Francisco, CA 94102',
		category: 'music',
		onLuma: false,
		inCityPermits: false,
		isFree: false,
	},
	{
		id: 'audit_20261129_opera_public_market',
		title: 'SF Opera End-of-Year Public Market',
		date: '2026-11-29',
		zip: '94102',
		layer94102: 'civic_and_cultural_anchors',
		venueName: 'War Memorial Opera House',
		venueAddress: '301 Van Ness Ave, San Francisco, CA 94102',
		category: 'community',
		onLuma: false,
		inCityPermits: false,
		isFree: true,
	},
	{
		id: 'audit_20261129_sfjazz_holiday_swing',
		title: 'SFJAZZ Holiday Swing',
		date: '2026-11-29',
		zip: '94102',
		layer94102: 'permitted_street_and_nightlife',
		venueName: 'SFJAZZ Center',
		venueAddress: '201 Franklin St, San Francisco, CA 94102',
		category: 'music',
		onLuma: false,
		inCityPermits: true,
		isFree: false,
	},
	{
		id: 'cur_20261130_creative_machines_ai',
		title: 'Creative Machines: AI, Art, & Us',
		date: '2026-11-30',
		zip: '94102',
		layer94102: 'grassroots_indoor_salons',
		venueName: '198 McAllister St',
		venueAddress: '198 McAllister St, San Francisco, CA 94102',
		category: 'tech',
		onLuma: true,
		inCityPermits: false,
		isFree: true,
	},
	{
		id: 'cur_f5614c7800e15911',
		title: 'City Hall Holiday Pop-up Shop',
		date: '2026-12-01',
		zip: '94102',
		layer94102: 'civic_and_cultural_anchors',
		venueName: 'San Francisco City Hall',
		venueAddress: '1 Dr Carlton B Goodlett Pl, San Francisco, CA 94102',
		category: 'community',
		onLuma: false,
		inCityPermits: false,
		isFree: true,
	},
	{
		id: 'cur_e2013f5a519106dd',
		title: 'Civic Center Plaza Tree Lighting',
		date: '2026-12-02',
		zip: '94102',
		layer94102: 'civic_and_cultural_anchors',
		venueName: 'Civic Center Plaza',
		venueAddress: '335 McAllister St, San Francisco, CA 94102',
		category: 'community',
		onLuma: false,
		inCityPermits: true,
		isFree: true,
	},
	{
		id: 'cur_235da871d9e2ca7c',
		title: 'Asian Art Museum: Mahjong & Mocktails Night',
		date: '2026-12-03',
		zip: '94102',
		layer94102: 'civic_and_cultural_anchors',
		venueName: 'Asian Art Museum',
		venueAddress: '200 Larkin St, San Francisco, CA 94102',
		category: 'community',
		onLuma: false,
		inCityPermits: false,
		isFree: false,
	},
	{
		id: 'cur_20261203_ai_tinkerers_agent_infra',
		title: 'AI Tinkerers SF: Agent Infrastructure Night',
		date: '2026-12-03',
		zip: '94102',
		layer94102: 'grassroots_indoor_salons',
		venueName: 'Omnara HQ',
		venueAddress: '466 Geary St, San Francisco, CA 94102',
		category: 'tech',
		onLuma: false,
		inCityPermits: false,
		isFree: true,
	},
	{
		id: 'cur_9c1e3cf4b66f2160',
		title: 'First Thursday Art Walk',
		date: '2026-12-03',
		zip: '94102',
		layer94102: 'grassroots_indoor_salons',
		venueName: 'Lower Polk / Geary Gallery Corridor',
		venueAddress: 'Geary & Polk St Corridor, San Francisco, CA 94102',
		category: 'arts',
		onLuma: false,
		inCityPermits: false,
		isFree: true,
	},
	{
		id: 'cur_20261204_hayes_valley_holiday_stroll',
		title: 'Hayes Valley 36th Annual Holiday Stroll',
		date: '2026-12-04',
		zip: '94102',
		layer94102: 'permitted_street_and_nightlife',
		venueName: 'Hayes Street & Octavia Promenade',
		venueAddress: 'Hayes St & Octavia St, San Francisco, CA 94102',
		category: 'community',
		onLuma: false,
		inCityPermits: true,
		isFree: true,
	},
	{
		id: 'cur_20261205_hayes_valley_farmers_market',
		title: "Hayes Valley Saturday Farmers' Market",
		date: '2026-12-05',
		zip: '94102',
		layer94102: 'permitted_street_and_nightlife',
		venueName: "Hayes Valley Farmers' Market",
		venueAddress: '450 Hayes St, San Francisco, CA 94102',
		category: 'community',
		onLuma: false,
		inCityPermits: true,
		isFree: true,
	},
	{
		id: 'cur_20261207_commons_builders_night',
		title: 'Builders Night @ The Commons SF (Dec 7)',
		date: '2026-12-07',
		zip: '94102',
		layer94102: 'grassroots_indoor_salons',
		venueName: 'The Commons SF',
		venueAddress: '550 & 540 Laguna St, San Francisco, CA 94102',
		category: 'tech',
		onLuma: true,
		inCityPermits: false,
		isFree: true,
	},
	{
		id: 'cur_20261208_sfpl_english_chinese_tech_dropin',
		title: 'English and Chinese Tech Drop-In (基本科技協助)',
		date: '2026-12-08',
		zip: '94102',
		layer94102: 'civic_and_cultural_anchors',
		venueName: 'San Francisco Public Library — Main Library',
		venueAddress: '100 Larkin St, San Francisco, CA 94102',
		category: 'community',
		onLuma: false,
		inCityPermits: false,
		isFree: true,
	},
	{
		id: 'cur_20261209_sfpl_awake_floating_city_book_club',
		title: 'One City One Book Club: Susanna Kwan',
		date: '2026-12-09',
		zip: '94102',
		layer94102: 'civic_and_cultural_anchors',
		venueName: 'San Francisco Public Library — Main Library',
		venueAddress: '100 Larkin St, San Francisco, CA 94102',
		category: 'community',
		onLuma: false,
		inCityPermits: false,
		isFree: true,
	},
	{
		id: 'cur_20261209_orpheum_the_outsiders_opening',
		title: 'The Outsiders (SF Opening Night at the Orpheum)',
		date: '2026-12-09',
		zip: '94102',
		layer94102: 'permitted_street_and_nightlife',
		venueName: 'Orpheum Theatre',
		venueAddress: '1192 Market St, San Francisco, CA 94102',
		category: 'arts',
		onLuma: false,
		inCityPermits: true,
		isFree: false,
	},
	{
		id: 'cur_20261210_sfpl_print_kwanimals_arion_press',
		title: 'Print Kwanimals with Arion Press',
		date: '2026-12-10',
		zip: '94102',
		layer94102: 'civic_and_cultural_anchors',
		venueName: 'San Francisco Public Library — Main Library',
		venueAddress: '100 Larkin St, San Francisco, CA 94102',
		category: 'community',
		onLuma: false,
		inCityPermits: false,
		isFree: true,
	},
	{
		id: 'cur_20261211_sfjazz_kenny_garrett',
		title: 'Kenny Garrett Ensemble at SFJAZZ',
		date: '2026-12-11',
		zip: '94102',
		layer94102: 'permitted_street_and_nightlife',
		venueName: 'SFJAZZ Center',
		venueAddress: '201 Franklin St, San Francisco, CA 94102',
		category: 'music',
		onLuma: false,
		inCityPermits: true,
		isFree: false,
	},
	{
		id: 'cur_20261213_sfpl_susanna_kwan_conversation',
		title: 'Susanna Kwan in Conversation with Becca Prowda',
		date: '2026-12-13',
		zip: '94102',
		layer94102: 'civic_and_cultural_anchors',
		venueName: 'San Francisco Public Library — Main Library',
		venueAddress: '100 Larkin St, San Francisco, CA 94102',
		category: 'community',
		onLuma: false,
		inCityPermits: false,
		isFree: true,
	},
	{
		id: 'cur_20261214_commons_builders_night',
		title: 'Builders Night @ The Commons SF (Dec 14)',
		date: '2026-12-14',
		zip: '94102',
		layer94102: 'grassroots_indoor_salons',
		venueName: 'The Commons SF',
		venueAddress: '550 & 540 Laguna St, San Francisco, CA 94102',
		category: 'tech',
		onLuma: true,
		inCityPermits: false,
		isFree: true,
	},
];

/**
 * 16 verified recurring anchor venues across 94107 and 94102:
 *   - 9 recurring Luma-publishing hosts (6 dual-publishers, 3 Luma-only)
 *   - 7 off-Luma cultural/civic anchor venues
 */
export const VERIFIED_ANCHOR_VENUES = [
	// 94107 — 5 recurring Luma hosts (4 active in-person Dec 2026 in North 94107 + 1 virtual-only in Dec)
	{
		name: 'South Park Commons',
		address: '380 Brannan St',
		zip: '94107',
		zone94107: 'north',
		lat: 37.7805,
		publishingModel: 'dual_publisher',
		activeInPersonDec2026Luma: true,
		hasCityEntertainmentPermit: false,
	},
	{
		name: 'European Startup Embassy',
		address: '461 Bryant St',
		zip: '94107',
		zone94107: 'north',
		lat: 37.7825,
		publishingModel: 'dual_publisher',
		activeInPersonDec2026Luma: true,
		hasCityEntertainmentPermit: false,
	},
	{
		name: 'E2B / 625 2nd St Loft',
		address: '625 2nd St',
		zip: '94107',
		zone94107: 'north',
		lat: 37.7815,
		publishingModel: 'luma_only',
		activeInPersonDec2026Luma: true,
		hasCityEntertainmentPermit: false,
	},
	{
		name: 'Slash Financial',
		address: '420 Bryant St',
		zip: '94107',
		zone94107: 'north',
		lat: 37.7821,
		publishingModel: 'luma_only',
		activeInPersonDec2026Luma: true,
		hasCityEntertainmentPermit: false,
	},
	{
		name: 'Convex',
		address: '444 De Haro St #218',
		zip: '94107',
		zone94107: 'south',
		lat: 37.7644,
		publishingModel: 'dual_publisher',
		activeInPersonDec2026Luma: false,
		hasCityEntertainmentPermit: false,
	},
	// 94107 — 4 South-94107 off-Luma cultural anchors
	{
		name: 'Bottom of the Hill',
		address: '1233 17th St',
		zip: '94107',
		zone94107: 'south',
		lat: 37.764927,
		publishingModel: 'off_luma',
		activeInPersonDec2026Luma: false,
		hasCityEntertainmentPermit: true,
	},
	{
		name: 'Museum of Craft and Design',
		address: '2569 3rd St',
		zip: '94107',
		zone94107: 'south',
		lat: 37.75702,
		publishingModel: 'off_luma',
		activeInPersonDec2026Luma: false,
		hasCityEntertainmentPermit: false,
	},
	{
		name: 'Dogpatch Hub',
		address: '1278 Minnesota St',
		zip: '94107',
		zone94107: 'south',
		lat: 37.7542,
		publishingModel: 'off_luma',
		activeInPersonDec2026Luma: false,
		hasCityEntertainmentPermit: false,
	},
	{
		name: 'Potrero Stage',
		address: '1695 18th St',
		zip: '94107',
		zone94107: 'south',
		lat: 37.7627,
		publishingModel: 'off_luma',
		activeInPersonDec2026Luma: false,
		hasCityEntertainmentPermit: false,
	},
	// 94102 — 4 recurring Luma hosts
	{
		name: 'The Commons SF',
		address: '540 & 550 Laguna St',
		zip: '94102',
		layer94102: 'grassroots_indoor_salons',
		publishingModel: 'dual_publisher',
		activeInPersonDec2026Luma: true,
		hasCityEntertainmentPermit: false,
	},
	{
		name: 'tiat (Intersection of Art & Tech)',
		address: '151 Powell St',
		zip: '94102',
		layer94102: 'grassroots_indoor_salons',
		publishingModel: 'dual_publisher',
		activeInPersonDec2026Luma: true,
		hasCityEntertainmentPermit: true,
		permitNumber: '1952',
		permitType: 'LLP',
	},
	{
		name: 'Imbue / Punk Software',
		address: '292 Ivy St, Unit F',
		zip: '94102',
		layer94102: 'grassroots_indoor_salons',
		publishingModel: 'dual_publisher',
		activeInPersonDec2026Luma: true,
		hasCityEntertainmentPermit: false,
	},
	{
		name: 'ACCELR8 (Market Hacker Hotel)',
		address: '1412 Market St',
		zip: '94102',
		layer94102: 'grassroots_indoor_salons',
		publishingModel: 'luma_only',
		activeInPersonDec2026Luma: true,
		hasCityEntertainmentPermit: false,
	},
	// 94102 — 3 off-Luma civic/cultural anchor venues
	{
		name: 'San Francisco Public Library — Main Library',
		address: '100 Larkin St',
		zip: '94102',
		layer94102: 'civic_and_cultural_anchors',
		publishingModel: 'off_luma',
		activeInPersonDec2026Luma: false,
		hasCityEntertainmentPermit: false,
	},
	{
		name: 'Asian Art Museum',
		address: '200 Larkin St',
		zip: '94102',
		layer94102: 'civic_and_cultural_anchors',
		publishingModel: 'off_luma',
		activeInPersonDec2026Luma: false,
		hasCityEntertainmentPermit: false,
	},
	{
		name: 'SFJAZZ Center',
		address: '201 Franklin St',
		zip: '94102',
		layer94102: 'permitted_street_and_nightlife',
		publishingModel: 'off_luma',
		activeInPersonDec2026Luma: false,
		hasCityEntertainmentPermit: true,
	},
];

/**
 * 7 verified ZIP-boundary traps excluded by strict ZIP-honest curation.
 */
export const VERIFIED_BOUNDARY_TRAPS = [
	{
		venue: 'UCSF Genentech Hall',
		address: '600 16th St',
		commonlyMisfiledAs: '94107',
		actualZip: '94158',
		whyItTrapsScrapers: 'Mission Bay neighborhood label spans both 94107 and 94158',
	},
	{
		venue: 'Frontier Tower',
		address: '995 Market St',
		commonlyMisfiledAs: '94102',
		actualZip: '94103',
		whyItTrapsScrapers: 'South side of Market St near 6th sits in 94103, across the street from 94102',
	},
	{
		venue: 'AWS Builder Loft',
		address: '525 Market St',
		commonlyMisfiledAs: '94107',
		actualZip: '94105',
		whyItTrapsScrapers: 'Tagged generically as SoMa / Downtown AI events',
	},
	{
		venue: 'PlanetScale / SF Database Meetup',
		address: '108 Natoma St',
		commonlyMisfiledAs: '94107',
		actualZip: '94105',
		whyItTrapsScrapers: 'South of Market label spans 5 ZIP codes (94102/94103/94105/94107/94108)',
	},
	{
		venue: '888 Brannan St / 650 Townsend St',
		address: '888 Brannan St & 650 Townsend St',
		commonlyMisfiledAs: '94107',
		actualZip: '94103',
		whyItTrapsScrapers: 'Same Brannan/Townsend AI corridor crosses the 7th/8th St ZIP cutoff into 94103',
	},
	{
		venue: 'Studio 45',
		address: '45 29th St',
		commonlyMisfiledAs: '94107',
		actualZip: '94110',
		whyItTrapsScrapers: 'Hardware/maker community often grouped with Dogpatch/Potrero',
	},
	{
		venue: 'Exploratorium (LangChain Dec 8)',
		address: 'Pier 15, Embarcadero',
		commonlyMisfiledAs: '94107',
		actualZip: '94111',
		whyItTrapsScrapers: 'Waterfront tech events bundled into broad SoMa/Embarcadero scrapes',
	},
];

export function normalizeZip(raw) {
	if (raw === null || raw === undefined) return null;
	const str = String(raw).trim();
	const match = str.match(/\b(\d{5})(?:-\d{4})?\b/);
	return match ? match[1] : null;
}

export function normalizeBan(raw) {
	if (raw === null || raw === undefined) return null;
	const digits = String(raw).replace(/\D/g, '');
	if (!digits) return null;
	return digits.padStart(7, '0');
}

export function normalizeStreetAddress(raw) {
	if (!raw) return '';
	return String(raw)
		.toUpperCase()
		.replace(/,\s*SAN FRANCISCO.*$/i, '')
		.replace(/(?:\b(?:SUITE|STE|UNIT|APT|FL|FLOOR)\b|#)\s*[A-Z0-9-]+\b/g, '')
		.replace(/\bSTREET\b/g, 'ST')
		.replace(/\bAVENUE\b/g, 'AVE')
		.replace(/\bBOULEVARD\b/g, 'BLVD')
		.replace(/\bPLACE\b/g, 'PL')
		.replace(/\bROAD\b/g, 'RD')
		.replace(/\bWAY\b/g, 'WAY')
		.replace(/\b0+(\d)/g, '$1')
		.replace(/[^A-Z0-9 ]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

export function isTechNaics(naicsCode) {
	if (!naicsCode) return false;
	const cleaned = String(naicsCode).replace(/\D/g, '');
	return TECH_NAICS_PREFIXES.some((prefix) => cleaned.startsWith(prefix));
}

export function classify94107Zone({ lat, neighborhood, streetAddress } = {}) {
	if (typeof lat === 'number' && Number.isFinite(lat)) {
		return lat >= LAT_94107_SPLIT ? 'north' : 'south';
	}

	const nhood = String(neighborhood || '').toLowerCase();
	if (nhood.includes('potrero') || nhood.includes('bayview')) return 'south';
	if (nhood.includes('south of market') || nhood.includes('financial district')) return 'north';

	const addr = normalizeStreetAddress(streetAddress);
	if (
		/\b(BRANNAN|BRYANT|TOWNSEND|KING|BERRY|SOUTH PARK|BLUXOME|COLIN P KELLY|2ND ST|4TH ST|5TH ST|6TH ST)\b/.test(
			addr,
		)
	) {
		return 'north';
	}
	if (
		/\b(17TH ST|18TH ST|19TH ST|20TH ST|22ND ST|23RD ST|25TH ST|MARIPOSA|MINNESOTA|TENNESSEE|ILLINOIS|INDIANA|CONNECTICUT|MISSOURI|CAROLINA|DE HARO|KANSAS|VERMONT|WISCONSIN|PENNSYLVANIA|TEXAS)\b/.test(
			addr,
		)
	) {
		return 'south';
	}
	// 3rd St splits at Mission Creek: < 1400 is North (SoMa/Mission Creek), >= 1800 is South (Dogpatch)
	const thirdMatch = addr.match(/^(\d+)\s+3RD ST\b/);
	if (thirdMatch) {
		return Number(thirdMatch[1]) < 1500 ? 'north' : 'south';
	}

	return 'unknown';
}

export function classify94102Layer({ layer94102, venueName, venueAddress, inCityPermits, onLuma } = {}) {
	if (
		layer94102 === 'permitted_street_and_nightlife' ||
		layer94102 === 'civic_and_cultural_anchors' ||
		layer94102 === 'grassroots_indoor_salons'
	) {
		return layer94102;
	}
	const combined = `${venueName || ''} ${venueAddress || ''}`.toLowerCase();
	if (
		/\b(library|sfpl|asian art museum|city hall|civic center plaza|symphony|opera|war memorial)\b/.test(
			combined,
		)
	) {
		return 'civic_and_cultural_anchors';
	}
	if (
		inCityPermits ||
		/\b(sfjazz|orpheum|hayes st|octavia|farmers'? market|holiday stroll|proxy|biergarten|phonobar)\b/.test(
			combined,
		)
	) {
		return 'permitted_street_and_nightlife';
	}
	if (onLuma || /\b(commons|tiat|imbue|accelr8|omnara|ai tinkerers|laguna|ivy st|geary|mcallister)\b/.test(combined)) {
		return 'grassroots_indoor_salons';
	}
	return 'grassroots_indoor_salons';
}

export function detectBoundaryTrap({ venueName, streetAddress, claimedZip, actualZip } = {}) {
	const normClaimed = normalizeZip(claimedZip);
	const normActual = normalizeZip(actualZip);
	const combined = `${venueName || ''} ${streetAddress || ''}`.toLowerCase();

	const knownTrap = VERIFIED_BOUNDARY_TRAPS.find((trap) => {
		const trapVenue = trap.venue.toLowerCase();
		const trapTokens = trap.address.toLowerCase().split('&').map((s) => s.trim());
		return (
			(venueName && trapVenue.includes(String(venueName).toLowerCase())) ||
			(venueName && String(venueName).toLowerCase().includes(trapVenue.split('(')[0].trim())) ||
			trapTokens.some((tok) => tok && combined.includes(tok))
		);
	});

	if (knownTrap) {
		const effectiveActual = normActual || knownTrap.actualZip;
		const isMisfiled = normClaimed ? normClaimed !== effectiveActual : true;
		return {
			isTrap: isMisfiled,
			actualZip: effectiveActual,
			claimedZip: normClaimed || knownTrap.commonlyMisfiledAs,
			matchedTrap: knownTrap.venue,
			reason: knownTrap.whyItTrapsScrapers,
		};
	}

	if (normClaimed && normActual && normClaimed !== normActual) {
		return {
			isTrap: true,
			actualZip: normActual,
			claimedZip: normClaimed,
			matchedTrap: null,
			reason: `Claimed ZIP ${normClaimed} differs from verified ZIP ${normActual}`,
		};
	}

	return {
		isTrap: false,
		actualZip: normActual || normClaimed,
		claimedZip: normClaimed,
		matchedTrap: null,
		reason: null,
	};
}

export function parseSodaPayload(rawText, status, url) {
	if (status < 200 || status >= 300) {
		const snippet = String(rawText || '').slice(0, 240);
		throw new Error(`DataSF HTTP ${status} for ${url}: ${snippet}`);
	}

	let parsed;
	try {
		parsed = JSON.parse(rawText);
	} catch (err) {
		throw new Error(`DataSF invalid JSON for ${url}: ${err.message}`);
	}

	if (!Array.isArray(parsed)) {
		const errMsg =
			parsed && typeof parsed === 'object'
				? parsed.message || parsed.errorCode || JSON.stringify(parsed).slice(0, 200)
				: String(parsed);
		throw new Error(`DataSF HTTP 200 error/non-array payload for ${url}: ${errMsg}`);
	}

	return parsed;
}

export async function fetchSodaAll(
	datasetId,
	{
		where = '',
		select = '',
		pageSize = 10000,
		maxPages = 20,
		timeoutMs = 25000,
		retryDelayMs = 800,
		allowEmpty = false,
		fetchImpl = fetch,
	} = {},
) {
	const rows = [];

	for (let page = 0; page < maxPages; page++) {
		const params = new URLSearchParams();
		params.set('$limit', String(pageSize));
		params.set('$offset', String(page * pageSize));
		params.set('$order', ':id');
		if (where) params.set('$where', where);
		if (select) params.set('$select', select);

		const url = `${SODA_BASE}/${datasetId}.json?${params.toString()}`;
		let lastErr = null;
		let pageRows = null;

		for (let attempt = 0; attempt < 2; attempt++) {
			const controller = new AbortController();
			const timer = setTimeout(() => controller.abort(), timeoutMs);
			try {
				const res = await fetchImpl(url, {
					headers: {
						Accept: 'application/json',
						'User-Agent': 'MyZipBlog-ShadowCalendar/1.0 (+https://blog.my.zip)',
					},
					signal: controller.signal,
				});
				const text = await res.text();
				clearTimeout(timer);

				if ((res.status === 429 || res.status >= 500) && attempt === 0) {
					lastErr = new Error(`Transient HTTP ${res.status} for ${url}`);
					if (retryDelayMs > 0) {
						await new Promise((r) => setTimeout(r, retryDelayMs));
					}
					continue;
				}

				pageRows = parseSodaPayload(text, res.status, url);
				lastErr = null;
				break;
			} catch (err) {
				clearTimeout(timer);
				lastErr = err;
				const isFatalPayloadError =
					err instanceof Error &&
					(err.message.startsWith('DataSF HTTP 4') ||
						err.message.startsWith('DataSF HTTP 200 error') ||
						err.message.startsWith('DataSF invalid JSON'));
				if (isFatalPayloadError || attempt === 1) {
					throw err;
				}
				if (retryDelayMs > 0) {
					await new Promise((r) => setTimeout(r, retryDelayMs));
				}
			}
		}

		if (lastErr) throw lastErr;
		rows.push(...pageRows);

		if (pageRows.length < pageSize) {
			if (!allowEmpty && rows.length === 0) {
				throw new Error(`DataSF dataset ${datasetId} returned 0 rows (empty dataset)`);
			}
			return rows;
		}
	}

	throw new Error(
		`DataSF pagination truncation guard triggered for ${datasetId}: reached maxPages=${maxPages} (${rows.length} rows)`,
	);
}

function approxMetersSquared(lon1, lat1, lon2, lat2) {
	const dLat = (lat1 - lat2) * 111320;
	const dLon = (lon1 - lon2) * 111320 * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180));
	return dLat * dLat + dLon * dLon;
}

export function buildBusinessSpatialIndex(businessRows, validNhoodsByZip = null) {
	const byBan = new Map();
	const byAddrVotes = new Map();
	const grid = new Map();
	const CELL_SIZE = 0.002; // ~200m grid cells

	for (const row of businessRows) {
		const zip = normalizeZip(row.business_zip);
		if (!zip) continue;

		const nhood = String(row.neighborhoods_analysis_boundaries || '').trim();
		const isCrosswalkClean =
			!validNhoodsByZip ||
			!nhood ||
			!validNhoodsByZip.has(zip) ||
			validNhoodsByZip.get(zip).has(nhood);

		const ban = normalizeBan(row.certificate_number);
		const addr = normalizeStreetAddress(row.full_business_address);
		const coords = row.location?.coordinates;
		const lon = Array.isArray(coords) ? Number(coords[0]) : NaN;
		const lat = Array.isArray(coords) ? Number(coords[1]) : NaN;
		const hasPoint = Number.isFinite(lon) && Number.isFinite(lat);
		const isGeomClean = !hasPoint || isInsideZipBbox(zip, lon, lat);

		const entry = { zip, addr, lon, lat, hasPoint, nhood };

		if (ban && isCrosswalkClean && isGeomClean) {
			if (!byBan.has(ban)) byBan.set(ban, []);
			byBan.get(ban).push(entry);
		}
		if (addr && isCrosswalkClean && isGeomClean) {
			if (!byAddrVotes.has(addr)) byAddrVotes.set(addr, new Map());
			const votes = byAddrVotes.get(addr);
			votes.set(zip, (votes.get(zip) || 0) + 1);
		}
		if (hasPoint && isCrosswalkClean && isGeomClean) {
			const gx = Math.floor(lon / CELL_SIZE);
			const gy = Math.floor(lat / CELL_SIZE);
			const key = `${gx}:${gy}`;
			if (!grid.has(key)) grid.set(key, []);
			grid.get(key).push(entry);
		}
	}

	const byAddr = new Map();
	for (const [addr, votes] of byAddrVotes.entries()) {
		let bestZip = null;
		let bestCount = 0;
		let total = 0;
		for (const [z, cnt] of votes.entries()) {
			total += cnt;
			if (cnt > bestCount) {
				bestCount = cnt;
				bestZip = z;
			}
		}
		if (bestZip && bestCount / total >= 0.6) {
			byAddr.set(addr, bestZip);
		}
	}

	function lookupNearestZip(lon, lat, { maxMeters = 180, minNeighbors = 3, minWeightShare = 0.6 } = {}) {
		if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
		const gx = Math.floor(lon / CELL_SIZE);
		const gy = Math.floor(lat / CELL_SIZE);
		const candidates = [];
		const maxDistSq = maxMeters * maxMeters;

		for (let dx = -1; dx <= 1; dx++) {
			for (let dy = -1; dy <= 1; dy++) {
				const bucket = grid.get(`${gx + dx}:${gy + dy}`);
				if (!bucket) continue;
				for (const item of bucket) {
					const distSq = approxMetersSquared(lon, lat, item.lon, item.lat);
					if (distSq <= maxDistSq) {
						candidates.push({ zip: item.zip, distSq });
					}
				}
			}
		}

		if (candidates.length < minNeighbors) return null;
		candidates.sort((a, b) => a.distSq - b.distSq);
		const topK = candidates.slice(0, 9);
		const weights = new Map();
		let totalWeight = 0;
		for (const c of topK) {
			const w = 1 / (Math.sqrt(c.distSq) + 5);
			weights.set(c.zip, (weights.get(c.zip) || 0) + w);
			totalWeight += w;
		}
		let bestZip = null;
		let bestWeight = -1;
		for (const [z, w] of weights.entries()) {
			if (w > bestWeight) {
				bestWeight = w;
				bestZip = z;
			}
		}
		if (!bestZip || bestWeight / totalWeight < minWeightShare) return null;
		return bestZip;
	}

	return { byBan, byAddr, lookupNearestZip };
}

export function resolvePermitZip(permit, spatialIndex, validNhoodsByZip = null) {
	const ban = normalizeBan(permit.ban);
	const addr = normalizeStreetAddress(permit.street_address);
	const nhood = String(permit.analysis_neighborhood || '').trim();
	const coords = permit.point?.coordinates;
	const lon = Array.isArray(coords) ? Number(coords[0]) : NaN;
	const lat = Array.isArray(coords) ? Number(coords[1]) : NaN;
	const hasPoint = Number.isFinite(lon) && Number.isFinite(lat);

	function passesCrosswalk(zip) {
		if (!zip) return false;
		if (hasPoint && !isInsideZipBbox(zip, lon, lat)) return false;
		if (!validNhoodsByZip || !nhood) return true;
		const allowed = validNhoodsByZip.get(zip);
		return !allowed || allowed.has(nhood);
	}

	// 1. Exact BAN + street address (or closest physical location within 200m sharing that BAN)
	if (ban && spatialIndex.byBan.has(ban)) {
		const matches = spatialIndex.byBan.get(ban);
		if (addr) {
			const addrMatch = matches.find((m) => m.addr === addr && passesCrosswalk(m.zip));
			if (addrMatch) {
				return {
					zip: addrMatch.zip,
					method: 'ban+address',
					inheritedLat: !hasPoint && addrMatch.hasPoint ? addrMatch.lat : undefined,
				};
			}
		}
		if (hasPoint) {
			let best = null;
			let bestDistSq = Infinity;
			for (const m of matches) {
				if (!m.hasPoint || !passesCrosswalk(m.zip)) continue;
				const dSq = approxMetersSquared(lon, lat, m.lon, m.lat);
				if (dSq < bestDistSq) {
					bestDistSq = dSq;
					best = m;
				}
			}
			if (best && bestDistSq <= 200 * 200) {
				return { zip: best.zip, method: 'ban+point' };
			}
		}
		// Only fall back to ban_unique when the permit lacks both coordinates and a distinct street address
		if (!hasPoint && !addr) {
			const validMatches = matches.filter((m) => passesCrosswalk(m.zip));
			const uniqueZips = new Set(validMatches.map((m) => m.zip));
			if (uniqueZips.size === 1) {
				const withPoint = validMatches.find((m) => m.hasPoint);
				return {
					zip: validMatches[0].zip,
					method: 'ban_unique',
					inheritedLat: withPoint ? withPoint.lat : undefined,
					inheritedAddress: validMatches[0].addr || undefined,
				};
			}
		}
	}

	// 2. Majority-vote exact normalized street address match in g8m3-pdis
	if (addr && spatialIndex.byAddr.has(addr)) {
		const candidate = spatialIndex.byAddr.get(addr);
		if (passesCrosswalk(candidate)) {
			return { zip: candidate, method: 'address' };
		}
	}

	// 3. Dense crosswalk-validated spatial kNN across target + border ZIPs
	if (hasPoint) {
		const nearestZip = spatialIndex.lookupNearestZip(lon, lat, {
			maxMeters: 160,
			minNeighbors: 3,
			minWeightShare: 0.65,
		});
		if (nearestZip && passesCrosswalk(nearestZip)) {
			return { zip: nearestZip, method: 'spatial_knn' };
		}
	}

	return { zip: null, method: 'unresolved' };
}

export function extractLineStringMidpoint(shape) {
	if (!shape || !Array.isArray(shape.coordinates) || shape.coordinates.length === 0) {
		return null;
	}
	// Handle LineString [[lon, lat], ...] or MultiLineString [[[lon, lat], ...]]
	let pts = shape.coordinates;
	if (Array.isArray(pts[0]) && Array.isArray(pts[0][0])) {
		pts = pts.flat();
	}
	const valid = pts.filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])));
	if (valid.length === 0) return null;
	const mid = valid[Math.floor(valid.length / 2)];
	return [Number(mid[0]), Number(mid[1])];
}

export function buildShadowCalendarSummary({
	fetchedAt,
	entertainmentPermits,
	streetClosures,
	registeredBusinesses,
	crosswalkRows,
	auditEvents = VERIFIED_AUDIT_EVENTS,
	anchorVenues = VERIFIED_ANCHOR_VENUES,
	boundaryTraps = VERIFIED_BOUNDARY_TRAPS,
}) {
	// 1. Crosswalk (jc98-7xvv) deduplicated many-to-many mapping (computed first to validate spatial joins)
	const validNhoodsByZip = new Map();
	const zipToNhoods = { '94107': new Set(), '94102': new Set() };
	const nhoodToZips = new Map();
	let crosswalkAsOf = null;

	for (const row of crosswalkRows) {
		const zip = normalizeZip(row.zip_code);
		const nhood = String(row.nhood || '').trim();
		if (!zip || !nhood) continue;
		if (row.data_as_of && (!crosswalkAsOf || row.data_as_of > crosswalkAsOf)) {
			crosswalkAsOf = row.data_as_of;
		}
		if (!validNhoodsByZip.has(zip)) validNhoodsByZip.set(zip, new Set());
		validNhoodsByZip.get(zip).add(nhood);
		if (zipToNhoods[zip]) zipToNhoods[zip].add(nhood);
		if (!nhoodToZips.has(nhood)) nhoodToZips.set(nhood, new Set());
		nhoodToZips.get(nhood).add(zip);
	}

	const spatialIndex = buildBusinessSpatialIndex(registeredBusinesses, validNhoodsByZip);

	// 2. Registered Businesses (g8m3-pdis) for 94107 & 94102
	const bizStats = {
		'94107': {
			totalActive: 0,
			openedSince2024: 0,
			techOpenedSince2024: 0,
			northActive: 0,
			southActive: 0,
			northTechSince2024: 0,
			southTechSince2024: 0,
			byNeighborhood: {},
		},
		'94102': {
			totalActive: 0,
			openedSince2024: 0,
			techOpenedSince2024: 0,
			byNeighborhood: {},
		},
	};
	let bizAsOf = null;

	for (const row of registeredBusinesses) {
		const zip = normalizeZip(row.business_zip);
		if (row.data_as_of && (!bizAsOf || row.data_as_of > bizAsOf)) {
			bizAsOf = row.data_as_of;
		}
		if (zip !== '94107' && zip !== '94102') continue;

		const bucket = bizStats[zip];
		bucket.totalActive += 1;

		const nhood = String(row.neighborhoods_analysis_boundaries || 'Unassigned').trim();
		bucket.byNeighborhood[nhood] = (bucket.byNeighborhood[nhood] || 0) + 1;

		const isRecent =
			typeof row.location_start_date === 'string' && row.location_start_date >= '2024-01-01';
		const tech = isTechNaics(row.self_reported_naics_code);

		if (isRecent) {
			bucket.openedSince2024 += 1;
			if (tech) bucket.techOpenedSince2024 += 1;
		}

		if (zip === '94107') {
			const coords = row.location?.coordinates;
			const lat = Array.isArray(coords) ? Number(coords[1]) : undefined;
			const zone = classify94107Zone({
				lat: Number.isFinite(lat) ? lat : undefined,
				neighborhood: nhood,
				streetAddress: row.full_business_address,
			});
			if (zone === 'north') {
				bucket.northActive += 1;
				if (isRecent && tech) bucket.northTechSince2024 += 1;
			} else if (zone === 'south') {
				bucket.southActive += 1;
				if (isRecent && tech) bucket.southTechSince2024 += 1;
			}
		}
	}

	// 3. Active Entertainment Permits (86e8-rfem) resolved to exact ZIPs
	const permitsByZip = { '94107': [], '94102': [] };
	const missionBayPermitsByZip = {};
	const hayesValleyLabelPermitsByZip = {};
	let permitsAsOf = null;

	for (const p of entertainmentPermits) {
		if (p.data_loaded_at && (!permitsAsOf || p.data_loaded_at > permitsAsOf)) {
			permitsAsOf = p.data_loaded_at;
		}
		const resolved = resolvePermitZip(p, spatialIndex, validNhoodsByZip);
		const zip = resolved.zip;
		const nhood = String(p.analysis_neighborhood || '').trim();

		if (nhood === 'Mission Bay') {
			const key = zip || 'other';
			missionBayPermitsByZip[key] = (missionBayPermitsByZip[key] || 0) + 1;
		}
		if (nhood === 'Hayes Valley') {
			const key = zip || 'other';
			hayesValleyLabelPermitsByZip[key] = (hayesValleyLabelPermitsByZip[key] || 0) + 1;
		}

		if (zip === '94107' || zip === '94102') {
			const coords = p.point?.coordinates;
			const rawLat = Array.isArray(coords) ? Number(coords[1]) : NaN;
			const effectiveLat = Number.isFinite(rawLat) ? rawLat : resolved.inheritedLat;
			const effectiveAddress = String(p.street_address || resolved.inheritedAddress || '').trim();
			permitsByZip[zip].push({
				permitNumber: String(p.permit_number || ''),
				dbaName: String(p.dba_name || '').trim(),
				streetAddress: effectiveAddress,
				activeLicenses: String(p.active_licenses || '').trim(),
				licenseType: String(p.license_type || '').trim(),
				analysisNeighborhood: nhood,
				zip,
				resolutionMethod: resolved.method,
				...(zip === '94107'
					? {
							zone94107: classify94107Zone({
								lat: Number.isFinite(effectiveLat) ? effectiveLat : undefined,
								neighborhood: nhood,
								streetAddress: effectiveAddress,
							}),
						}
					: {}),
			});
		}
	}

	const permits94107North = permitsByZip['94107'].filter((p) => p.zone94107 === 'north');
	const permits94107South = permitsByZip['94107'].filter((p) => p.zone94107 === 'south');

	// 4. Temporary Street Closures (8x25-yybr) mapped by LineString midpoint to exact ZIP
	const closuresByZip = {
		'94107': { totalSegments: 0, cases: new Map() },
		'94102': { totalSegments: 0, cases: new Map() },
	};
	let closuresAsOf = null;

	for (const row of streetClosures) {
		if (row.data_as_of && (!closuresAsOf || row.data_as_of > closuresAsOf)) {
			closuresAsOf = row.data_as_of;
		}
		const midpoint = extractLineStringMidpoint(row.shape);
		if (!midpoint) continue;
		const zip = spatialIndex.lookupNearestZip(midpoint[0], midpoint[1], {
			maxMeters: 180,
			minNeighbors: 3,
			minWeightShare: 0.65,
		});
		if (zip !== '94107' && zip !== '94102') continue;
		if (!isInsideZipBbox(zip, midpoint[0], midpoint[1])) continue;
		if (isExcludedBorderClosure(row, zip)) continue;

		const bucket = closuresByZip[zip];
		bucket.totalSegments += 1;
		const caseNum = String(row.case_num || row.objectid || '').trim();
		if (!bucket.cases.has(caseNum)) {
			bucket.cases.set(caseNum, {
				caseNum,
				caseName: String(row.case_name || '').trim(),
				type: String(row.type || '').trim(),
				status: String(row.status || '').trim(),
				street: String(row.street || '').trim(),
				locDesc: String(row.loc_desc || '').trim(),
				startDate: row.start_date ? String(row.start_date).slice(0, 10) : null,
				endDate: row.end_date ? String(row.end_date).slice(0, 10) : null,
				segmentCount: 0,
				...(zip === '94107'
					? {
							zone94107: classify94107Zone({
								lat: midpoint[1],
								streetAddress: row.street || row.loc_desc,
							}),
						}
					: {}),
			});
		}
		bucket.cases.get(caseNum).segmentCount += 1;
	}

	function summarizeClosureCases(caseMap) {
		const all = Array.from(caseMap.values());
		const byType = {};
		const byStatus = {};
		for (const c of all) {
			byType[c.type] = (byType[c.type] || 0) + 1;
			byStatus[c.status] = (byStatus[c.status] || 0) + 1;
		}
		const specialEvents = all.filter((c) => c.type === 'Special Event');
		const sharedSpaces = all.filter((c) => c.type === 'Roadway Shared Spaces');
		return {
			distinctCases: all.length,
			specialEventCases: specialEvents.length,
			sharedSpacesCases: sharedSpaces.length,
			byType,
			byStatus,
			notableCases: all
				.filter((c) => c.type === 'Special Event' || /hayes|octavia|dogpatch|potrero|civic/i.test(c.caseName))
				.sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''))
				.slice(0, 20),
		};
	}

	// 5. Audit Join Metrics (34 events + 16 anchor venues + 7 boundary traps)
	const events94107 = auditEvents.filter((e) => e.zip === '94107');
	const events94102 = auditEvents.filter((e) => e.zip === '94102');

	const events94107North = events94107.filter((e) => classify94107Zone(e) === 'north');
	const events94107South = events94107.filter((e) => classify94107Zone(e) === 'south');

	const events94102ByLayer = {
		permitted_street_and_nightlife: events94102.filter(
			(e) => classify94102Layer(e) === 'permitted_street_and_nightlife',
		),
		civic_and_cultural_anchors: events94102.filter(
			(e) => classify94102Layer(e) === 'civic_and_cultural_anchors',
		),
		grassroots_indoor_salons: events94102.filter(
			(e) => classify94102Layer(e) === 'grassroots_indoor_salons',
		),
	};

	const lumaHosts = anchorVenues.filter((v) => v.publishingModel !== 'off_luma');
	const activeDecLuma94107 = lumaHosts.filter((v) => v.zip === '94107' && v.activeInPersonDec2026Luma);
	const activeDecLuma94107North = activeDecLuma94107.filter((v) => v.zone94107 === 'north');
	const activeDecLuma94107South = activeDecLuma94107.filter((v) => v.zone94107 === 'south');

	const totalEvents = auditEvents.length;
	const eventsOnLuma = auditEvents.filter((e) => e.onLuma).length;
	const eventsInCityPermits = auditEvents.filter((e) => e.inCityPermits).length;
	const eventsInNeither = auditEvents.filter((e) => !e.onLuma && !e.inCityPermits).length;

	return {
		generatedAt: fetchedAt,
		datasets: {
			entertainmentPermits: {
				id: DATASETS.entertainmentPermits,
				url: `https://data.sf.gov/d/${DATASETS.entertainmentPermits}`,
				citywideRowCount: entertainmentPermits.length,
				dataAsOf: permitsAsOf,
			},
			streetClosures: {
				id: DATASETS.streetClosures,
				url: `https://data.sf.gov/d/${DATASETS.streetClosures}`,
				citywideRowCount: streetClosures.length,
				dataAsOf: closuresAsOf,
			},
			registeredBusinesses: {
				id: DATASETS.registeredBusinesses,
				url: `https://data.sf.gov/d/${DATASETS.registeredBusinesses}`,
				queriedZipRowCount: registeredBusinesses.length,
				dataAsOf: bizAsOf,
			},
			neighborhoodZipCrosswalk: {
				id: DATASETS.neighborhoodZipCrosswalk,
				url: `https://data.sf.gov/d/${DATASETS.neighborhoodZipCrosswalk}`,
				citywideRowCount: crosswalkRows.length,
				dataAsOf: crosswalkAsOf,
			},
		},
		crosswalk: {
			zip94107Neighborhoods: Array.from(zipToNhoods['94107']).sort(),
			zip94102Neighborhoods: Array.from(zipToNhoods['94102']).sort(),
			neighborhoodsSpanningMultipleZips: {
				'Mission Bay': Array.from(nhoodToZips.get('Mission Bay') || []).sort(),
				'Potrero Hill': Array.from(nhoodToZips.get('Potrero Hill') || []).sort(),
				'Hayes Valley': Array.from(nhoodToZips.get('Hayes Valley') || []).sort(),
				'South of Market': Array.from(nhoodToZips.get('South of Market') || []).sort(),
			},
			permitLabelLeakage: {
				missionBayAnalysisLabelByActualZip: missionBayPermitsByZip,
				hayesValleyAnalysisLabelByActualZip: hayesValleyLabelPermitsByZip,
			},
		},
		zip94107: {
			businesses: bizStats['94107'],
			entertainmentPermits: {
				total: permitsByZip['94107'].length,
				north: permits94107North.length,
				south: permits94107South.length,
				sampleNorth: permits94107North.slice(0, 8).map((p) => `${p.dbaName} (${p.streetAddress})`),
				sampleSouth: permits94107South.slice(0, 8).map((p) => `${p.dbaName} (${p.streetAddress})`),
				records: permitsByZip['94107'],
			},
			streetClosures: {
				totalSegments: closuresByZip['94107'].totalSegments,
				...summarizeClosureCases(closuresByZip['94107'].cases),
			},
			audit: {
				totalEvents: events94107.length,
				northEvents: events94107North.length,
				southEvents: events94107South.length,
				northTechEvents: events94107North.filter((e) => e.category === 'tech').length,
				southOffLumaEvents: events94107South.filter((e) => !e.onLuma).length,
				activeDecInPersonLumaHostsTotal: activeDecLuma94107.length,
				activeDecInPersonLumaHostsNorth: activeDecLuma94107North.length,
				activeDecInPersonLumaHostsSouth: activeDecLuma94107South.length,
			},
		},
		zip94102: {
			businesses: bizStats['94102'],
			entertainmentPermits: {
				total: permitsByZip['94102'].length,
				byLicenseCode: permitsByZip['94102'].reduce((acc, p) => {
					const code = p.activeLicenses.split(',')[0].trim() || 'OTHER';
					acc[code] = (acc[code] || 0) + 1;
					return acc;
				}, {}),
				sampleVenues: permitsByZip['94102'].slice(0, 10).map((p) => `${p.dbaName} (${p.streetAddress})`),
				records: permitsByZip['94102'],
			},
			streetClosures: {
				totalSegments: closuresByZip['94102'].totalSegments,
				...summarizeClosureCases(closuresByZip['94102'].cases),
			},
			audit: {
				totalEvents: events94102.length,
				layers: {
					permittedStreetAndNightlife: events94102ByLayer.permitted_street_and_nightlife.length,
					civicAndCulturalAnchors: events94102ByLayer.civic_and_cultural_anchors.length,
					grassrootsIndoorSalons: events94102ByLayer.grassroots_indoor_salons.length,
				},
				recurringLumaHosts: anchorVenues.filter((v) => v.zip === '94102' && v.publishingModel !== 'off_luma')
					.length,
				offLumaAnchorVenues: anchorVenues.filter((v) => v.zip === '94102' && v.publishingModel === 'off_luma')
					.length,
			},
		},
		overallAudit: {
			window: '2026-11-28 to 2026-12-14',
			totalEvents,
			totalAnchorVenues: anchorVenues.length,
			recurringLumaHosts: lumaHosts.length,
			dualPublisherHosts: lumaHosts.filter((v) => v.publishingModel === 'dual_publisher').length,
			lumaOnlyHosts: lumaHosts.filter((v) => v.publishingModel === 'luma_only').length,
			offLumaCulturalCivicAnchors: anchorVenues.filter((v) => v.publishingModel === 'off_luma').length,
			boundaryTrapsCount: boundaryTraps.length,
			eventsOnLuma,
			eventsInCityPermits,
			eventsInNeither,
			missedIfOnlyCityPermitsPct: Math.round(((totalEvents - eventsInCityPermits) / totalEvents) * 100),
			missedIfOnlyLumaPct: Math.round(((totalEvents - eventsOnLuma) / totalEvents) * 100),
		},
		boundaryTraps,
	};
}

function escapeXml(value) {
	return String(value)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

function formatNum(n) {
	return Number(n || 0).toLocaleString('en-US');
}

export function render94107ChartSvg(summary) {
	const z = summary.zip94107;
	const northTech = z.businesses.northTechSince2024;
	const southTech = z.businesses.southTechSince2024;
	const northPermits = z.entertainmentPermits.north;
	const southPermits = z.entertainmentPermits.south;
	const northLuma = z.audit.activeDecInPersonLumaHostsNorth;
	const southLuma = z.audit.activeDecInPersonLumaHostsSouth;
	const northEvents = z.audit.northEvents;
	const southEvents = z.audit.southEvents;
	const southOffLuma = z.audit.southOffLumaEvents;

	const rows = [
		{
			label: 'New Tech Businesses (2024–26)',
			sub: 'DataSF g8m3-pdis (NAICS 5415/5112/5182/5132/5417)',
			north: northTech,
			south: southTech,
		},
		{
			label: 'Active Entertainment Permits',
			sub: 'DataSF 86e8-rfem (POE · LLP · FPAS)',
			north: northPermits,
			south: southPermits,
		},
		{
			label: 'Active Dec In-Person Luma Hosts',
			sub: 'Verified 30–120 cap recurring spaces',
			north: northLuma,
			south: southLuma,
		},
		{
			label: 'Curated Neighborhood Events',
			sub: 'Nov 28–Dec 14 MyZip audit (all 8 South off-Luma)',
			north: northEvents,
			south: southEvents,
		},
	];

	const barMaxW = 280;
	const centerX = 600;
	const startY = 212;
	const rowGap = 82;

	const rowSvg = rows
		.map((r, i) => {
			const y = startY + i * rowGap;
			const maxVal = Math.max(r.north, r.south, 1);
			const northW = r.north === 0 ? 0 : Math.max(12, Math.round((r.north / maxVal) * barMaxW));
			const southW = r.south === 0 ? 0 : Math.max(12, Math.round((r.south / maxVal) * barMaxW));

			const northLabelX = centerX - 18 - barMaxW - 14;
			const southLabelX = centerX + 18 + barMaxW + 14;

			return `
  <g>
    <text x="${centerX}" y="${y - 16}" text-anchor="middle" font-family="${CHART_FONT_STACK}" font-size="17" font-weight="700" fill="#0f172a">${escapeXml(r.label)}</text>
    <text x="${centerX}" y="${y + 2}" text-anchor="middle" font-family="${CHART_FONT_STACK}" font-size="12.5" fill="#64748b">${escapeXml(r.sub)}</text>

    <!-- Track backgrounds -->
    <rect x="${centerX - 18 - barMaxW}" y="${y + 12}" width="${barMaxW}" height="26" rx="6" fill="#eff6ff" />
    <rect x="${centerX + 18}" y="${y + 12}" width="${barMaxW}" height="26" rx="6" fill="#fef3c7" />

    <!-- North bar (grows left from center) -->
    ${northW > 0 ? `<rect x="${centerX - 18 - northW}" y="${y + 12}" width="${northW}" height="26" rx="6" fill="#2563eb" />` : ''}
    <text x="${northLabelX}" y="${y + 31}" text-anchor="end" font-family="${CHART_FONT_STACK}" font-size="19" font-weight="700" fill="#1d4ed8">${escapeXml(formatNum(r.north))}</text>

    <!-- South bar (grows right from center) -->
    ${southW > 0 ? `<rect x="${centerX + 18}" y="${y + 12}" width="${southW}" height="26" rx="6" fill="#d97706" />` : ''}
    <text x="${southLabelX}" y="${y + 31}" text-anchor="start" font-family="${CHART_FONT_STACK}" font-size="19" font-weight="700" fill="#b45309">${escapeXml(formatNum(r.south))}</text>
  </g>`;
		})
		.join('\n');

	const dateStamp = String(summary.generatedAt || '').slice(0, 10);

	return `<svg width="1200" height="630" viewBox="0 0 1200 630" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg94107" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" />
      <stop offset="100%" stop-color="#f8fafc" />
    </linearGradient>
  </defs>

  <rect width="1200" height="630" fill="url(#bg94107)" />
  <rect x="0" y="0" width="600" height="8" fill="#2563eb" />
  <rect x="600" y="0" width="600" height="8" fill="#d97706" />

  <!-- Header -->
  <text x="56" y="48" font-family="${CHART_FONT_STACK}" font-size="14" font-weight="700" fill="#2563eb" letter-spacing="1.4">SF 94107 · NORTH VS. SOUTH OF 16TH STREET</text>
  <text x="56" y="84" font-family="${CHART_FONT_STACK}" font-size="31" font-weight="700" fill="#0f172a">One ZIP Code, Two Unlinked Calendars</text>
  <text x="56" y="112" font-family="${CHART_FONT_STACK}" font-size="15.5" fill="#475569">Comparing live DataSF registrations &amp; permits against our Nov 28–Dec 14 verified event audit</text>

  <!-- Column headers -->
  <rect x="56" y="130" width="510" height="36" rx="8" fill="#eff6ff" stroke="#bfdbfe" stroke-width="1" />
  <text x="311" y="153" text-anchor="middle" font-family="${CHART_FONT_STACK}" font-size="14.5" font-weight="700" fill="#1d4ed8">NORTH 94107 · SoMa &amp; South Park (Brannan / Townsend / 2nd)</text>

  <rect x="634" y="130" width="510" height="36" rx="8" fill="#fffbeb" stroke="#fde68a" stroke-width="1" />
  <text x="889" y="153" text-anchor="middle" font-family="${CHART_FONT_STACK}" font-size="14.5" font-weight="700" fill="#b45309">SOUTH 94107 · Potrero Hill &amp; Dogpatch (17th–22nd / 3rd St)</text>

  <!-- Center divider -->
  <line x1="${centerX}" y1="184" x2="${centerX}" y2="532" stroke="#e2e8f0" stroke-width="2" stroke-dasharray="4 4" />

  ${rowSvg}

  <!-- Bottom takeaway pill -->
  <rect x="56" y="544" width="1088" height="34" rx="8" fill="#f1f5f9" />
  <text x="600" y="566" text-anchor="middle" font-family="${CHART_FONT_STACK}" font-size="14" font-weight="700" fill="#334155">Key finding: ${northLuma} of ${northLuma + southLuma} active Dec Luma hosts sit in North 94107 — while ${southOffLuma} of ${southEvents} South 94107 cultural events (Bottom of the Hill, MCD, Dogpatch Hub) run off-Luma.</text>

  <!-- Attribution footer -->
  <text x="56" y="608" font-family="${CHART_FONT_STACK}" font-size="14" font-weight="700" fill="#2563eb">blog.my.zip</text>
  <text x="146" y="608" font-family="${CHART_FONT_STACK}" font-size="13" fill="#64748b">· Live DataSF (86e8-rfem, g8m3-pdis, 8x25-yybr, jc98-7xvv) + MyZip 94107 Audit · Pulled ${escapeXml(dateStamp)}</text>
</svg>`;
}

export function render94102ChartSvg(summary) {
	const z2 = summary.zip94102;
	const ov = summary.overallAudit;
	const l1 = z2.audit.layers.permittedStreetAndNightlife;
	const l2 = z2.audit.layers.civicAndCulturalAnchors;
	const l3 = z2.audit.layers.grassrootsIndoorSalons;
	const total94102 = z2.audit.totalEvents;
	const permits94102 = z2.entertainmentPermits.total;
	const closureCases94102 = z2.streetClosures.distinctCases;
	const lumaHosts94102 = z2.audit.recurringLumaHosts;
	const dateStamp = String(summary.generatedAt || '').slice(0, 10);

	const layers = [
		{
			badge: 'LAYER 1 · CITY PERMITS',
			title: 'Permitted Street Closures, EZ & Licensed Venues',
			statBig: `${l1} of ${total94102} events`,
			statSub: `${permits94102} active Ent. Permits · ${closureCases94102} street-closure cases`,
			examples: 'SFJAZZ · Orpheum Theatre · Hayes St Farmers Market · Holiday Stroll · Octavia corridor',
			accent: '#0f766e',
			soft: '#f0fdfa',
			border: '#99f6e4',
			pct: Math.round((l1 / Math.max(total94102, 1)) * 100),
		},
		{
			badge: 'LAYER 2 · CIVIC & CULTURAL',
			title: 'Public & Nonprofit Institutions (Off-Luma, Non-POE)',
			statBig: `${l2} of ${total94102} events`,
			statSub: '0 Entertainment Commission permits required · 0 on Luma',
			examples: 'SFPL Main Library (5 drops) · Asian Art Museum · Davies Symphony · Opera · City Hall',
			accent: '#2563eb',
			soft: '#eff6ff',
			border: '#bfdbfe',
			pct: Math.round((l2 / Math.max(total94102, 1)) * 100),
		},
		{
			badge: 'LAYER 3 · SHADOW CALENDAR',
			title: 'Grassroots Indoor Salons, Builder Nights & Art Rooms',
			statBig: `${l3} of ${total94102} events`,
			statSub: `${l3} audited salon events · 0 in city permit tables`,
			examples: 'The Commons SF (Laguna) · AI Tinkerers (Geary) · Imbue (Ivy St) · ACCELR8 (Market)',
			accent: '#7c3aed',
			soft: '#f5f3ff',
			border: '#ddd6fe',
			pct: Math.round((l3 / Math.max(total94102, 1)) * 100),
		},
	];

	const cardY0 = 148;
	const cardH = 104;
	const cardGap = 16;

	const layerCards = layers
		.map((layer, idx) => {
			const y = cardY0 + idx * (cardH + cardGap);
			const barW = Math.max(24, Math.round((layer.pct / 100) * 230));
			return `
  <g>
    <rect x="56" y="${y}" width="1088" height="${cardH}" rx="12" fill="${layer.soft}" stroke="${layer.border}" stroke-width="1.5" />
    <rect x="56" y="${y}" width="10" height="${cardH}" rx="5" fill="${layer.accent}" />

    <text x="84" y="${y + 26}" font-family="${CHART_FONT_STACK}" font-size="12" font-weight="700" fill="${layer.accent}" letter-spacing="1">${escapeXml(layer.badge)}</text>
    <text x="84" y="${y + 53}" font-family="${CHART_FONT_STACK}" font-size="21" font-weight="700" fill="#0f172a">${escapeXml(layer.title)}</text>
    <text x="84" y="${y + 79}" font-family="${CHART_FONT_STACK}" font-size="14" fill="#475569">${escapeXml(layer.examples)}</text>

    <!-- Right metric column -->
    <text x="1122" y="${y + 34}" text-anchor="end" font-family="${CHART_FONT_STACK}" font-size="22" font-weight="700" fill="${layer.accent}">${escapeXml(layer.statBig)} (${layer.pct}%)</text>
    <rect x="892" y="${y + 46}" width="230" height="14" rx="7" fill="#ffffff" stroke="${layer.border}" stroke-width="1" />
    <rect x="892" y="${y + 46}" width="${barW}" height="14" rx="7" fill="${layer.accent}" />
    <text x="1122" y="${y + 82}" text-anchor="end" font-family="${CHART_FONT_STACK}" font-size="13" fill="#475569">${escapeXml(layer.statSub)}</text>
  </g>`;
		})
		.join('\n');

	return `<svg width="1200" height="630" viewBox="0 0 1200 630" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg94102" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" />
      <stop offset="100%" stop-color="#f8fafc" />
    </linearGradient>
  </defs>

  <rect width="1200" height="630" fill="url(#bg94102)" />
  <rect x="0" y="0" width="400" height="8" fill="#0f766e" />
  <rect x="400" y="0" width="400" height="8" fill="#2563eb" />
  <rect x="800" y="0" width="400" height="8" fill="#7c3aed" />

  <!-- Header -->
  <text x="56" y="54" font-family="${CHART_FONT_STACK}" font-size="14" font-weight="700" fill="#0f766e" letter-spacing="1.4">SF 94102 · HAYES VALLEY &amp; CIVIC CENTER</text>
  <text x="56" y="92" font-family="${CHART_FONT_STACK}" font-size="31" font-weight="700" fill="#0f172a">The Three Unlinked Layers of 94102 Civic Life</text>
  <text x="56" y="121" font-family="${CHART_FONT_STACK}" font-size="16" fill="#475569">Audited Nov 28–Dec 14 events (${total94102} verified in 94102) joined with live DataSF permit tables</text>

  ${layerCards}

  <!-- Combined blind-spot summary banner -->
  <rect x="56" y="512" width="1088" height="66" rx="10" fill="#0f172a" />
  <text x="82" y="540" font-family="${CHART_FONT_STACK}" font-size="15" font-weight="700" fill="#f8fafc">The Discovery Blind Spot (All ${ov.totalEvents} Audited 94107 + 94102 Events):</text>
  <text x="82" y="564" font-family="${CHART_FONT_STACK}" font-size="14" fill="#cbd5e1">Check only City Permits → miss ${ov.missedIfOnlyCityPermitsPct}% (${ov.totalEvents - ov.eventsInCityPermits}/${ov.totalEvents}).  Check only Luma → miss ${ov.missedIfOnlyLumaPct}% (${ov.totalEvents - ov.eventsOnLuma}/${ov.totalEvents}).  ${ov.eventsInNeither} events appear in neither.</text>

  <!-- Attribution footer -->
  <text x="56" y="608" font-family="${CHART_FONT_STACK}" font-size="14" font-weight="700" fill="#2563eb">blog.my.zip</text>
  <text x="146" y="608" font-family="${CHART_FONT_STACK}" font-size="13" fill="#64748b">· Live DataSF (86e8-rfem, 8x25-yybr, g8m3-pdis, jc98-7xvv) + MyZip Audit · Pulled ${escapeXml(dateStamp)}</text>
</svg>`;
}

export async function writeCharts(summary, outDir) {
	await fs.mkdir(outDir, { recursive: true });
	const charts = [
		{ name: 'shadow-calendar-94107-split', svg: render94107ChartSvg(summary) },
		{ name: 'shadow-calendar-94102-layers', svg: render94102ChartSvg(summary) },
	];

	for (const chart of charts) {
		const svgPath = path.join(outDir, `${chart.name}.svg`);
		const pngPath = path.join(outDir, `${chart.name}.png`);
		await fs.writeFile(svgPath, chart.svg, 'utf8');
		const pngBuf = await sharp(Buffer.from(chart.svg))
			.resize(1200, 630)
			.png({ compressionLevel: 9, palette: false })
			.toBuffer();
		await fs.writeFile(pngPath, pngBuf);
	}
}

export async function runPipeline({
	dataOutPath = path.join(REPO_ROOT, 'src/data/shadow-calendar-94107-94102.json'),
	chartsOutDir = path.join(REPO_ROOT, 'public/charts'),
	fetchImpl = fetch,
} = {}) {
	const zipInClause = CONTEXT_ZIPS.map((z) => `'${z}'`).join(',');

	console.log('[shadow-calendar] Fetching 4 live DataSF SODA datasets...');
	const [crosswalkRows, entertainmentPermits, streetClosures, registeredBusinesses] =
		await Promise.all([
			fetchSodaAll(DATASETS.neighborhoodZipCrosswalk, {
				pageSize: 1000,
				maxPages: 5,
				fetchImpl,
			}),
			fetchSodaAll(DATASETS.entertainmentPermits, {
				pageSize: 2000,
				maxPages: 5,
				fetchImpl,
			}),
			fetchSodaAll(DATASETS.streetClosures, {
				pageSize: 5000,
				maxPages: 10,
				fetchImpl,
			}),
			fetchSodaAll(DATASETS.registeredBusinesses, {
				where: `business_zip in(${zipInClause}) AND location_end_date IS NULL AND dba_end_date IS NULL`,
				select:
					'certificate_number,dba_name,full_business_address,business_zip,location_start_date,self_reported_naics_code,neighborhoods_analysis_boundaries,location,data_as_of',
				pageSize: 15000,
				maxPages: 10,
				fetchImpl,
			}),
		]);

	const summary = buildShadowCalendarSummary({
		fetchedAt: new Date().toISOString(),
		entertainmentPermits,
		streetClosures,
		registeredBusinesses,
		crosswalkRows,
	});

	await fs.mkdir(path.dirname(dataOutPath), { recursive: true });
	await fs.writeFile(dataOutPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
	await writeCharts(summary, chartsOutDir);

	console.log('[shadow-calendar] Wrote snapshot:', dataOutPath);
	console.log('[shadow-calendar] Wrote charts:', chartsOutDir);
	console.log(
		'[shadow-calendar] Summary:',
		JSON.stringify(
			{
				z94107Permits: `${summary.zip94107.entertainmentPermits.total} (N:${summary.zip94107.entertainmentPermits.north} / S:${summary.zip94107.entertainmentPermits.south})`,
				z94107Biz: `${summary.zip94107.businesses.totalActive} active, ${summary.zip94107.businesses.techOpenedSince2024} tech 2024+ (N:${summary.zip94107.businesses.northTechSince2024} / S:${summary.zip94107.businesses.southTechSince2024})`,
				z94107Closures: `${summary.zip94107.streetClosures.distinctCases} cases (${summary.zip94107.streetClosures.specialEventCases} special events)`,
				z94102Permits: summary.zip94102.entertainmentPermits.total,
				z94102Biz: `${summary.zip94102.businesses.totalActive} active, ${summary.zip94102.businesses.techOpenedSince2024} tech 2024+`,
				z94102Closures: `${summary.zip94102.streetClosures.distinctCases} cases (${summary.zip94102.streetClosures.specialEventCases} special events)`,
				overallAudit: summary.overallAudit,
			},
			null,
			2,
		),
	);

	return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
	runPipeline().catch((err) => {
		console.error('[shadow-calendar] FATAL:', err?.stack || err);
		process.exit(1);
	});
}
