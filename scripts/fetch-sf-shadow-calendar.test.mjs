import assert from 'node:assert/strict';
import test from 'node:test';
import {
	VERIFIED_ANCHOR_VENUES,
	VERIFIED_AUDIT_EVENTS,
	VERIFIED_BOUNDARY_TRAPS,
	buildBusinessSpatialIndex,
	buildShadowCalendarSummary,
	classify94102Layer,
	classify94107Zone,
	detectBoundaryTrap,
	extractLineStringMidpoint,
	fetchSodaAll,
	isExcludedBorderClosure,
	isInsideZipBbox,
	isTechNaics,
	normalizeBan,
	normalizeStreetAddress,
	normalizeZip,
	parseSodaPayload,
	render94102ChartSvg,
	render94107ChartSvg,
	resolvePermitZip,
} from './fetch-sf-shadow-calendar.mjs';

test('normalizeZip extracts 5-digit ZIPs and rejects invalid values', () => {
	assert.equal(normalizeZip('94107'), '94107');
	assert.equal(normalizeZip(' 94102-1234 '), '94102');
	assert.equal(normalizeZip('San Francisco, CA 94158'), '94158');
	assert.equal(normalizeZip('9410'), null);
	assert.equal(normalizeZip(''), null);
	assert.equal(normalizeZip(null), null);
	assert.equal(normalizeZip(undefined), null);
});

test('normalizeBan zero-pads 6-digit BANs to 7 digits', () => {
	assert.equal(normalizeBan('481151'), '0481151');
	assert.equal(normalizeBan('0414825'), '0414825');
	assert.equal(normalizeBan('1023445'), '1023445');
	assert.equal(normalizeBan(''), null);
});

test('normalizeStreetAddress strips unit numbers and standardizes suffixes', () => {
	assert.equal(normalizeStreetAddress('444 De Haro Street #218, San Francisco, CA 94107'), '444 DE HARO ST');
	assert.equal(normalizeStreetAddress('0380 Brannan St Suite 200'), '380 BRANNAN ST');
});

test('isTechNaics identifies software, systems design, hosting, and R&D prefixes', () => {
	assert.equal(isTechNaics('541511'), true);
	assert.equal(isTechNaics('511210'), true);
	assert.equal(isTechNaics('518210'), true);
	assert.equal(isTechNaics('513210'), true);
	assert.equal(isTechNaics('541715'), true);
	assert.equal(isTechNaics('722410'), false);
	assert.equal(isTechNaics(''), false);
});

test('classify94107Zone cleanly splits North vs South 94107 across 16th St', () => {
	// Coordinates: Brannan/2nd/King (North) vs 17th/Minnesota/3rd Dogpatch (South)
	assert.equal(classify94107Zone({ lat: 37.7805 }), 'north'); // 380 Brannan St
	assert.equal(classify94107Zone({ lat: 37.7755 }), 'north'); // 670 5th St
	assert.equal(classify94107Zone({ lat: 37.764927 }), 'south'); // Bottom of the Hill (1233 17th St)
	assert.equal(classify94107Zone({ lat: 37.754253 }), 'south'); // Minnesota St Project

	// Neighborhood fallback when lat is absent
	assert.equal(classify94107Zone({ neighborhood: 'Potrero Hill' }), 'south');
	assert.equal(classify94107Zone({ neighborhood: 'South of Market' }), 'north');

	// Street address fallback including 3rd St block-number split
	assert.equal(classify94107Zone({ streetAddress: '380 Brannan St' }), 'north');
	assert.equal(classify94107Zone({ streetAddress: '701 3rd St' }), 'north');
	assert.equal(classify94107Zone({ streetAddress: '2569 3rd St' }), 'south');
	assert.equal(classify94107Zone({ streetAddress: '1278 Minnesota St' }), 'south');
	assert.equal(classify94107Zone({ streetAddress: 'Unknown Plaza' }), 'unknown');
});

test('classify94102Layer separates 94102 into three distinct layers', () => {
	assert.equal(
		classify94102Layer({
			venueName: 'SFJAZZ Center',
			venueAddress: '201 Franklin St',
			inCityPermits: true,
		}),
		'permitted_street_and_nightlife',
	);
	assert.equal(
		classify94102Layer({
			venueName: 'Hayes Valley Farmers Market',
			venueAddress: '450 Hayes St',
			inCityPermits: true,
		}),
		'permitted_street_and_nightlife',
	);
	assert.equal(
		classify94102Layer({
			venueName: 'San Francisco Public Library — Main Library',
			venueAddress: '100 Larkin St',
			inCityPermits: false,
		}),
		'civic_and_cultural_anchors',
	);
	assert.equal(
		classify94102Layer({
			venueName: 'Asian Art Museum',
			venueAddress: '200 Larkin St',
			inCityPermits: false,
		}),
		'civic_and_cultural_anchors',
	);
	assert.equal(
		classify94102Layer({
			venueName: 'The Commons SF',
			venueAddress: '550 & 540 Laguna St',
			onLuma: true,
			inCityPermits: false,
		}),
		'grassroots_indoor_salons',
	);
	assert.equal(
		classify94102Layer({
			venueName: 'tiat',
			venueAddress: '151 Powell St',
			onLuma: true,
			inCityPermits: false,
		}),
		'grassroots_indoor_salons',
	);
});

test('detectBoundaryTrap flags all verified boundary traps (94158/94103/94105/94110/94111)', () => {
	const cases = [
		{ venueName: 'UCSF Genentech Hall', streetAddress: '600 16th St', claimedZip: '94107', expectedZip: '94158' },
		{ venueName: 'Frontier Tower', streetAddress: '995 Market St', claimedZip: '94102', expectedZip: '94103' },
		{ venueName: 'AWS Builder Loft', streetAddress: '525 Market St', claimedZip: '94107', expectedZip: '94105' },
		{ venueName: 'PlanetScale', streetAddress: '108 Natoma St', claimedZip: '94107', expectedZip: '94105' },
		{ venueName: 'Airbnb / Brannan', streetAddress: '888 Brannan St', claimedZip: '94107', expectedZip: '94103' },
		{ venueName: 'Studio 45', streetAddress: '45 29th St', claimedZip: '94107', expectedZip: '94110' },
		{ venueName: 'Exploratorium', streetAddress: 'Pier 15, Embarcadero', claimedZip: '94107', expectedZip: '94111' },
	];

	for (const tc of cases) {
		const res = detectBoundaryTrap(tc);
		assert.equal(res.isTrap, true, `Expected trap for ${tc.venueName}`);
		assert.equal(res.actualZip, tc.expectedZip);
	}

	// Valid in-ZIP venue should not be flagged
	const ok = detectBoundaryTrap({
		venueName: 'Bottom of the Hill',
		streetAddress: '1233 17th St',
		claimedZip: '94107',
		actualZip: '94107',
	});
	assert.equal(ok.isTrap, false);
	assert.equal(ok.actualZip, '94107');

	// If someone properly tags UCSF Genentech Hall as 94158, it is not misfiled
	const honest = detectBoundaryTrap({
		venueName: 'UCSF Genentech Hall',
		streetAddress: '600 16th St',
		claimedZip: '94158',
		actualZip: '94158',
	});
	assert.equal(honest.isTrap, false);
});

test('parseSodaPayload rejects non-200 HTTP, invalid JSON, and HTTP 200 SODA error objects', () => {
	assert.throws(() => parseSodaPayload('Bad Request', 400, 'https://data.sf.gov/x'), /HTTP 400/);
	assert.throws(() => parseSodaPayload('Rate Limited', 429, 'https://data.sf.gov/x'), /HTTP 429/);
	assert.throws(() => parseSodaPayload('Server Error', 503, 'https://data.sf.gov/x'), /HTTP 503/);
	assert.throws(() => parseSodaPayload('<html>oops</html>', 200, 'https://data.sf.gov/x'), /invalid JSON/);
	assert.throws(
		() =>
			parseSodaPayload(
				JSON.stringify({ error: true, errorCode: 'query.soql.no-such-column', message: 'No such column' }),
				200,
				'https://data.sf.gov/x',
			),
		/HTTP 200 error/,
	);
	assert.deepEqual(parseSodaPayload('[{"id":"1"}]', 200, 'https://data.sf.gov/x'), [{ id: '1' }]);
});

test('fetchSodaAll paginates cleanly, retries transient 500 once, and fails on empty or truncated datasets', async () => {
	// Multi-page pagination with transient 500 retry on page 0
	let calls = 0;
	const mockFetch = async (url) => {
		calls += 1;
		if (calls === 1) {
			return { status: 500, text: async () => 'upstream hiccup' };
		}
		if (url.includes('%24offset=0')) {
			return { status: 200, text: async () => JSON.stringify([{ id: 1 }, { id: 2 }]) };
		}
		return { status: 200, text: async () => JSON.stringify([{ id: 3 }]) };
	};

	const rows = await fetchSodaAll('test-ds', {
		pageSize: 2,
		maxPages: 5,
		retryDelayMs: 0,
		fetchImpl: mockFetch,
	});
	assert.equal(rows.length, 3);
	assert.equal(calls, 3);

	// Empty dataset must fail loudly
	await assert.rejects(
		() =>
			fetchSodaAll('empty-ds', {
				pageSize: 10,
				maxPages: 2,
				retryDelayMs: 0,
				fetchImpl: async () => ({ status: 200, text: async () => '[]' }),
			}),
		/empty dataset/,
	);

	// Truncation guard must fail loudly when maxPages is exhausted with a full page
	await assert.rejects(
		() =>
			fetchSodaAll('huge-ds', {
				pageSize: 2,
				maxPages: 2,
				retryDelayMs: 0,
				fetchImpl: async () => ({ status: 200, text: async () => JSON.stringify([{ a: 1 }, { a: 2 }]) }),
			}),
		/pagination truncation guard/,
	);

	// HTTP 200 SODA error object must fail loudly without swallowing
	await assert.rejects(
		() =>
			fetchSodaAll('err-ds', {
				pageSize: 10,
				maxPages: 2,
				retryDelayMs: 0,
				fetchImpl: async () => ({
					status: 200,
					text: async () => JSON.stringify({ error: true, message: 'SoQL parse failure' }),
				}),
			}),
		/HTTP 200 error/,
	);
});

test('resolvePermitZip disambiguates multi-location BANs by address/point and rejects border leakage', () => {
	const index = buildBusinessSpatialIndex([
		{
			certificate_number: '0481151',
			full_business_address: '1 Warriors Way',
			business_zip: '94158',
			location: { type: 'Point', coordinates: [-122.3875755, 37.768005] },
		},
		{
			certificate_number: '0481151',
			full_business_address: '1360 Fairfax Ave',
			business_zip: '94124',
			location: { type: 'Point', coordinates: [-122.384457, 37.740069] },
		},
		{
			certificate_number: '0414825',
			full_business_address: '1233 17th St',
			business_zip: '94107',
			location: { type: 'Point', coordinates: [-122.396427, 37.764927] },
		},
	]);

	// Chase Center should resolve to 94158 (not 94124 or 94107)
	const chase = resolvePermitZip(
		{
			ban: '481151',
			street_address: '1 WARRIORS WAY',
			point: { type: 'Point', coordinates: [-122.3875755, 37.768005] },
		},
		index,
	);
	assert.equal(chase.zip, '94158');
	assert.equal(chase.method, 'ban+address');

	// Bottom of the Hill resolves cleanly to 94107
	const both = resolvePermitZip(
		{
			ban: '0414825',
			street_address: '1233 17TH ST',
			point: { type: 'Point', coordinates: [-122.396427, 37.764927] },
		},
		index,
	);
	assert.equal(both.zip, '94107');

	// Crosswalk filter must reject distant parent-company BANs and out-of-neighborhood permits
	const validNhoods = new Map([
		['94102', new Set(['Hayes Valley', 'Tenderloin'])],
		['94107', new Set(['Potrero Hill', 'South of Market', 'Mission Bay'])],
	]);
	const guardedIndex = buildBusinessSpatialIndex(
		[
			{
				certificate_number: '9999999',
				full_business_address: '24 Willie Mays Plaza',
				business_zip: '94107',
				neighborhoods_analysis_boundaries: 'South of Market',
				location: { type: 'Point', coordinates: [-122.3893, 37.7786] },
			},
			// Out-of-neighborhood geocoder outlier must be excluded from spatial index
			{
				certificate_number: '8888888',
				full_business_address: '4649 Geary Blvd',
				business_zip: '94102',
				neighborhoods_analysis_boundaries: 'Inner Richmond',
				location: { type: 'Point', coordinates: [-122.469, 37.7805] },
			},
		],
		validNhoods,
	);
	// Permit at Pier 48 / 302 Valencia >200m away with parent BAN must NOT inherit 94107
	const distantParent = resolvePermitZip(
		{
			ban: '9999999',
			street_address: '302 VALENCIA ST',
			analysis_neighborhood: 'Mission',
			point: { type: 'Point', coordinates: [-122.422, 37.768] },
		},
		guardedIndex,
		validNhoods,
	);
	assert.equal(distantParent.zip, null);

	// Blank-point/blank-address permit (Oracle Park) resolves via ban_unique and inherits lat
	const blankPoint = resolvePermitZip(
		{ ban: '9999999', street_address: '', analysis_neighborhood: '' },
		guardedIndex,
		validNhoods,
	);
	assert.equal(blankPoint.zip, '94107');
	assert.equal(blankPoint.inheritedLat, 37.7786);

	// Geographic bounding envelopes reject FiDi/Pier 39 outliers from 94107 and 94102
	assert.equal(isInsideZipBbox('94107', -122.3962, 37.7955), false); // 4 Embarcadero Ctr (94111)
	assert.equal(isInsideZipBbox('94107', -122.3964, 37.7649), true); // Bottom of the Hill (94107)
	assert.equal(isInsideZipBbox('94102', -122.4023, 37.7913), false); // 220 Montgomery St (94104)
	assert.equal(isInsideZipBbox('94102', -122.4212, 37.7762), true); // SFJAZZ (94102)

	// LineString midpoint extraction
	assert.deepEqual(
		extractLineStringMidpoint({
			type: 'LineString',
			coordinates: [
				[-122.423, 37.7768],
				[-122.424, 37.7767],
				[-122.425, 37.7766],
			],
		}),
		[-122.424, 37.7767],
	);
});

test('buildShadowCalendarSummary reconciles ground-truth audit (34 events, 16 venues, 7 traps) and renders valid SVGs', () => {
	assert.equal(VERIFIED_AUDIT_EVENTS.length, 34);
	assert.equal(VERIFIED_ANCHOR_VENUES.length, 16);
	assert.equal(VERIFIED_BOUNDARY_TRAPS.length, 7);

	const summary = buildShadowCalendarSummary({
		fetchedAt: '2026-12-05T15:30:00.000Z',
		crosswalkRows: [
			{ nhood: 'Mission Bay', zip_code: '94107', data_as_of: '2023-06-20' },
			{ nhood: 'Mission Bay', zip_code: '94158', data_as_of: '2023-06-20' },
			{ nhood: 'Mission Bay', zip_code: '94158', data_as_of: '2023-06-20' }, // duplicate
			{ nhood: 'Potrero Hill', zip_code: '94107', data_as_of: '2023-06-20' },
			{ nhood: 'Hayes Valley', zip_code: '94102', data_as_of: '2023-06-20' },
		],
		registeredBusinesses: [
			{
				certificate_number: '0414825',
				full_business_address: '1233 17th St',
				business_zip: '94107',
				location_start_date: '2007-01-01T00:00:00.000',
				self_reported_naics_code: '722410',
				neighborhoods_analysis_boundaries: 'Potrero Hill',
				location: { type: 'Point', coordinates: [-122.396427, 37.764927] },
				data_as_of: '2026-12-05',
			},
			{
				certificate_number: '1199999',
				full_business_address: '380 Brannan St',
				business_zip: '94107',
				location_start_date: '2025-03-01T00:00:00.000',
				self_reported_naics_code: '541511',
				neighborhoods_analysis_boundaries: 'South of Market',
				location: { type: 'Point', coordinates: [-122.3935, 37.7805] },
				data_as_of: '2026-12-05',
			},
			{
				certificate_number: '0368251',
				full_business_address: '201 Franklin St',
				business_zip: '94102',
				location_start_date: '2013-01-01T00:00:00.000',
				self_reported_naics_code: '711130',
				neighborhoods_analysis_boundaries: 'Hayes Valley',
				location: { type: 'Point', coordinates: [-122.4212, 37.7762] },
				data_as_of: '2026-12-05',
			},
		],
		entertainmentPermits: [
			{
				permit_number: '152',
				ban: '0414825',
				dba_name: 'Bottom of the Hill',
				street_address: '1233 17TH ST',
				active_licenses: 'POE',
				license_type: 'Place of Entertainment',
				analysis_neighborhood: 'Potrero Hill',
				point: { type: 'Point', coordinates: [-122.396427, 37.764927] },
				data_loaded_at: '2026-12-04',
			},
			{
				permit_number: '1151',
				ban: '0368251',
				dba_name: 'SF Jazz',
				street_address: '201 FRANKLIN ST',
				active_licenses: 'POE',
				license_type: 'Place of Entertainment',
				analysis_neighborhood: 'Hayes Valley',
				point: { type: 'Point', coordinates: [-122.4212, 37.7762] },
				data_loaded_at: '2026-12-04',
			},
		],
		streetClosures: [
			{
				objectid: '1',
				case_num: '1493851',
				case_name: 'Hayes Valley Farmers Market',
				type: 'Special Event',
				status: 'Permitted',
				street: 'HAYES ST',
				loc_desc: 'HAYES ST between OCTAVIA ST and GOUGH ST',
				start_date: '2026-12-05T00:00:00.000',
				shape: {
					type: 'LineString',
					coordinates: [
						[-122.4212, 37.7762],
						[-122.4213, 37.7763],
					],
				},
				data_as_of: '2026-12-04',
			},
		],
	});

	assert.equal(summary.overallAudit.totalEvents, 34);
	assert.equal(summary.overallAudit.totalAnchorVenues, 16);
	assert.equal(summary.overallAudit.boundaryTrapsCount, 7);
	assert.equal(summary.zip94107.audit.totalEvents, 14);
	assert.equal(summary.zip94107.audit.northEvents, 6);
	assert.equal(summary.zip94107.audit.southEvents, 8);
	assert.equal(summary.zip94107.audit.activeDecInPersonLumaHostsNorth, 4);
	assert.equal(summary.zip94107.audit.activeDecInPersonLumaHostsSouth, 0);
	assert.equal(summary.zip94102.audit.totalEvents, 20);
	assert.equal(
		summary.zip94102.audit.layers.permittedStreetAndNightlife +
			summary.zip94102.audit.layers.civicAndCulturalAnchors +
			summary.zip94102.audit.layers.grassrootsIndoorSalons,
		20,
	);
	// Crosswalk duplicates deduplicated
	assert.deepEqual(summary.crosswalk.neighborhoodsSpanningMultipleZips['Mission Bay'], ['94107', '94158']);

	// Charts render cleanly at 1200x630 with attribution
	const svg94107 = render94107ChartSvg(summary);
	const svg94102 = render94102ChartSvg(summary);
	assert.match(svg94107, /viewBox="0 0 1200 630"/);
	assert.match(svg94107, /blog\.my\.zip/);
	assert.match(svg94102, /viewBox="0 0 1200 630"/);
	assert.match(svg94102, /blog\.my\.zip/);
	assert.doesNotMatch(svg94102, /tiat \(Powell\)/i, 'TIAT holds active LLP permit #1952 and must not be listed as unpermitted');
});

test('fact-check guards: TIAT carries active LLP permit #1952 and 12th St case 1652902 is excluded from 94102', () => {
	const tiat = VERIFIED_ANCHOR_VENUES.find((v) => /tiat/i.test(v.name));
	assert.ok(tiat, 'TIAT anchor venue present');
	assert.equal(tiat.hasCityEntertainmentPermit, true);
	assert.equal(tiat.permitNumber, '1952');
	assert.equal(tiat.permitType, 'LLP');

	assert.equal(
		isExcludedBorderClosure(
			{
				case_num: '1652902',
				street: '12TH ST',
				loc_desc: '12TH ST between MARKET ST and SOUTH VAN NESS AVE',
			},
			'94102',
		),
		true,
	);
	assert.equal(
		isExcludedBorderClosure(
			{
				case_num: '1493851',
				street: 'HAYES ST',
				loc_desc: 'HAYES ST between OCTAVIA ST and GOUGH ST',
			},
			'94102',
		),
		false,
	);
});
