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
import { fetchUpcomingEvents } from '../src/lib/events.ts';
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
		'https://my.zip/us/94107/events?s=share&utm_source=blog&utm_medium=pilot_pill',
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
	assert.equal(parsed.searchParams.get('s'), 'share');
	assert.equal(parsed.searchParams.get('utm_source'), 'reddit');
	assert.equal(parsed.searchParams.get('utm_medium'), 'blog_via');
	assert.equal(parsed.searchParams.get('utm_campaign'), 'sf-events-pilot-94107');
	assert.equal(parsed.searchParams.get('utm_content'), 'pilot_pill');

	assert.equal(
		canonicalCopyUrl('https://blog.my.zip', '/blog/sf-events-pilot-94107/'),
		'https://blog.my.zip/blog/sf-events-pilot-94107/',
	);
});

test('extractSitemapUrls extracts deduplicated blog.my.zip URLs from sitemap XML', () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myzip-blog-sitemap-'));
	try {
		fs.writeFileSync(
			path.join(tmpDir, 'sitemap-0.xml'),
			`<?xml version="1.0" encoding="UTF-8"?>
			<urlset>
				<url><loc>https://blog.my.zip/</loc></url>
				<url><loc>https://blog.my.zip/blog/sf-events-pilot-94107/</loc></url>
				<url><loc>https://blog.my.zip/blog/sf-events-pilot-94107/</loc></url>
				<url><loc>https://evil.example/ignored</loc></url>
			</urlset>`,
			'utf8',
		);
		const urls = extractSitemapUrls(tmpDir);
		assert.deepEqual(urls, [
			'https://blog.my.zip/',
			'https://blog.my.zip/blog/sf-events-pilot-94107/',
		]);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test('fetchUpcomingEvents falls back cleanly with deterministic nowMs when API is unreachable', async () => {
	const prevBase = process.env.MYZIP_API_BASE;
	process.env.MYZIP_API_BASE = 'http://127.0.0.1:1';
	try {
		const fixedNow = Date.parse('2026-12-16T00:00:00Z');
		const res94107 = await fetchUpcomingEvents('94107', 8, fixedNow);
		const res94102 = await fetchUpcomingEvents('94102', 8, fixedNow);
		assert.equal(res94107.source, 'fallback');
		assert.equal(res94102.source, 'fallback');
		assert.ok(res94107.events.length >= 5, '94107 should have fresh W51 fallback events');
		assert.ok(res94102.events.length >= 4, '94102 should have fresh W51 fallback events');
	} finally {
		if (prevBase === undefined) delete process.env.MYZIP_API_BASE;
		else process.env.MYZIP_API_BASE = prevBase;
	}
});
