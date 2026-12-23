import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
	applyAttributionToUrl,
	canonicalCopyUrl,
	derivePageSlug,
	detectInboundAttribution,
	getOrCaptureAttribution,
	mapReferrerToSource,
	resetMemoryAttributionForTests,
	sanitizeToken,
} from '../src/lib/attribution.ts';
import { fetchUpcomingEvents, normalizeAndSortEvents } from '../src/lib/events.ts';
import { buildSitemapLastmodMap, resolveSitemapLastmod } from '../src/lib/sitemap-lastmod.mjs';
import { extractSitemapUrls } from './extract-sitemap-urls.mjs';

test('attribution sanitizes tokens, ignores self-referrers, and deny-lists reserved concierge/blog tokens', () => {
	assert.equal(sanitizeToken('  Reddit_SF  '), 'reddit_sf');
	assert.equal(sanitizeToken('user@email.com'), null);
	assert.equal(sanitizeToken('has space'), null);
	assert.equal(sanitizeToken('a'.repeat(33)), null);

	assert.equal(mapReferrerToSource('https://blog.my.zip/blog/test/'), null);
	assert.equal(mapReferrerToSource('https://my.zip/us/94107'), null);
	assert.equal(mapReferrerToSource('http://localhost:4321/'), null);
	assert.equal(mapReferrerToSource('https://www.reddit.com/r/sanfrancisco/'), 'reddit');
	assert.equal(mapReferrerToSource('https://m.naver.com/'), 'naver');
	assert.equal(mapReferrerToSource('https://potreroview.net/story'), 'potrero_view');

	assert.equal(detectInboundAttribution('?utm_source=concierge', ''), null);
	assert.equal(detectInboundAttribution('?utm_source=blog', ''), null);
	assert.deepEqual(detectInboundAttribution('?utm_source=potrero_view&utm_medium=newsletter', ''), {
		source: 'potrero_view',
		medium: 'newsletter',
	});
});

test('getOrCaptureAttribution is first-write-wins and resilient to blocked storage', () => {
	resetMemoryAttributionForTests();
	const throwingStorage = {
		getItem() {
			throw new Error('SecurityError');
		},
		setItem() {
			throw new Error('SecurityError');
		},
	};
	const captured = getOrCaptureAttribution({
		search: '?utm_source=reddit',
		referrer: '',
		storage: throwingStorage,
	});
	assert.deepEqual(captured, { source: 'reddit', medium: 'blog_via' });

	const map = new Map();
	const memStorage = {
		getItem: (k) => map.get(k) ?? null,
		setItem: (k, v) => map.set(k, v),
	};
	const first = getOrCaptureAttribution({
		search: '',
		referrer: 'https://news.ycombinator.com/item?id=1',
		storage: memStorage,
	});
	assert.deepEqual(first, { source: 'hn', medium: 'blog_via' });
	const second = getOrCaptureAttribution({
		search: '?utm_source=reddit',
		referrer: '',
		storage: memStorage,
	});
	assert.deepEqual(second, { source: 'hn', medium: 'blog_via' });
});

test('applyAttributionToUrl rewrites outbound my.zip links idempotently and excludes /legal/*', () => {
	assert.equal(derivePageSlug('/'), 'home');
	assert.equal(derivePageSlug('/blog/sf-events-pilot-94107/'), 'sf-events-pilot-94107');

	const legal = 'https://my.zip/legal/privacy';
	assert.equal(applyAttributionToUrl(legal, '/blog/test/', { source: 'hn', medium: 'blog_via' }), legal);

	const lookalike = 'https://my.zip.evil.com/us/94107';
	assert.equal(applyAttributionToUrl(lookalike, '/', { source: 'hn', medium: 'blog_via' }), lookalike);

	const firstPass = applyAttributionToUrl(
		'https://my.zip/us/94107?s=share&utm_source=blog&utm_medium=pilot_pill#today',
		'/blog/sf-events-pilot-94107/',
		{ source: 'reddit', medium: 'blog_via' },
	);
	const secondPass = applyAttributionToUrl(
		firstPass,
		'/blog/sf-events-pilot-94107/',
		{ source: 'reddit', medium: 'blog_via' },
	);
	assert.equal(secondPass, firstPass);
	const parsed = new URL(firstPass);
	assert.equal(parsed.searchParams.get('r'), 'blog_home');
	assert.equal(parsed.searchParams.get('s'), 'share');
	assert.equal(parsed.searchParams.get('utm_source'), 'reddit');
	assert.equal(parsed.searchParams.get('utm_medium'), 'blog_via');
	assert.equal(parsed.searchParams.get('utm_campaign'), 'sf-events-pilot-94107');
	assert.equal(parsed.searchParams.get('utm_content'), 'pilot_pill');
	assert.equal(parsed.hash, '#today');

	// Preserves explicit cookieless ?r= cohorts on KR locality links without duplicating query strings
	const krHref = applyAttributionToUrl(
		'https://my.zip/kr/locality/kr_11200?r=blog_kr_seongsu#feed',
		'/ko/seongsu-daily-guide/',
		null,
	);
	const krParsed = new URL(krHref);
	assert.equal(krParsed.searchParams.get('r'), 'blog_kr_seongsu');
	assert.equal(krParsed.searchParams.get('s'), 'share');
	assert.equal(krParsed.hash, '#feed');
	assert.equal(krHref.split('?').length, 2);

	assert.equal(
		canonicalCopyUrl('https://blog.my.zip', '/blog/sf-events-pilot-94107/'),
		'https://blog.my.zip/blog/sf-events-pilot-94107/',
	);
});

test('extractSitemapUrls extracts deduplicated blog.my.zip URLs from sitemap XML with lastmod', () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myzip-blog-sitemap-'));
	try {
		fs.writeFileSync(
			path.join(tmpDir, 'sitemap-0.xml'),
			`<?xml version="1.0" encoding="UTF-8"?>
			<urlset>
				<url><loc>https://blog.my.zip/</loc><lastmod>2026-12-22T00:00:00.000Z</lastmod></url>
				<url><loc>https://blog.my.zip/ko/seongsu-daily-guide/</loc><lastmod>2026-12-22T00:00:00.000Z</lastmod></url>
				<url><loc>https://blog.my.zip/blog/sf-events-pilot-94107/</loc></url>
				<url><loc>https://blog.my.zip/blog/sf-events-pilot-94107/</loc></url>
				<url><loc>https://evil.example/ignored</loc></url>
			</urlset>`,
			'utf8',
		);
		const urls = extractSitemapUrls(tmpDir);
		assert.deepEqual(urls, [
			'https://blog.my.zip/',
			'https://blog.my.zip/ko/seongsu-daily-guide/',
			'https://blog.my.zip/blog/sf-events-pilot-94107/',
		]);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test('buildSitemapLastmodMap produces deterministic ISO dates for blog and /ko/ pages', () => {
	const map = buildSitemapLastmodMap(process.cwd());
	assert.ok(resolveSitemapLastmod('https://blog.my.zip/', map));
	assert.ok(resolveSitemapLastmod('https://blog.my.zip/blog/', map));
	assert.ok(resolveSitemapLastmod('https://blog.my.zip/ko/', map));
	assert.equal(
		resolveSitemapLastmod('https://blog.my.zip/ko/seongsu-daily-guide/', map),
		'2026-12-22T00:00:00.000Z',
	);
	assert.equal(
		resolveSitemapLastmod('https://blog.my.zip/ko/gangnam-daily-guide/', map),
		'2026-12-22T00:00:00.000Z',
	);
	assert.equal(
		resolveSitemapLastmod('https://blog.my.zip/ko/bundang-pangyo-daily-guide/', map),
		'2026-12-22T00:00:00.000Z',
	);
});

test('fetchUpcomingEvents returns empty instead of expired W51 fallback events and filters past events', async () => {
	const prevBase = process.env.MYZIP_API_BASE;
	process.env.MYZIP_API_BASE = 'http://127.0.0.1:1';
	try {
		const fixedNow = Date.parse('2026-12-22T20:00:00Z');
		const res94107 = await fetchUpcomingEvents('94107', 8, fixedNow);
		const res94102 = await fetchUpcomingEvents('94102', 8, fixedNow);
		assert.equal(res94107.source, 'empty');
		assert.equal(res94102.source, 'empty');
		assert.equal(res94107.events.length, 0);
		assert.equal(res94102.events.length, 0);

		const filtered = normalizeAndSortEvents(
			[
				{
					id: 'past_event',
					title: 'Expired W51 Event',
					venueName: 'Old Venue',
					venueAddress: '123 Main St',
					startsAt: '2026-12-20T03:00:00Z',
					isFree: true,
					zipCode: '94107',
				},
				{
					id: 'future_later',
					title: 'Future Event B',
					venueName: 'Venue B',
					venueAddress: '456 Main St',
					startsAt: '2026-12-26T02:00:00Z',
					isFree: true,
					zipCode: '94107',
				},
				{
					id: 'future_sooner',
					title: 'Future Event A',
					venueName: 'Venue A',
					venueAddress: '789 Main St',
					startsAt: '2026-12-24T02:00:00Z',
					isFree: false,
					zipCode: '94107',
				},
			],
			8,
			fixedNow,
		);
		assert.deepEqual(
			filtered.map((e) => e.id),
			['future_sooner', 'future_later'],
		);
	} finally {
		if (prevBase === undefined) delete process.env.MYZIP_API_BASE;
		else process.env.MYZIP_API_BASE = prevBase;
	}
});
