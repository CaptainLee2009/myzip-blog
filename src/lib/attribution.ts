export interface BlogAttribution {
	source: string;
	medium: string;
}

export interface StorageLike {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
}

const STORAGE_KEY = 'myzip_blog_attr_v1';
const TOKEN_RE = /^[a-z0-9_-]{1,32}$/;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const GOOGLE_HOST_RE = /^(?:[a-z0-9-]+\.)*google\.[a-z.]{2,6}$/;
// Reserved inbound utm_source tokens that must never be forwarded from blog
// links onto my.zip (prevents colliding with direct blog attribution or
// /kr/weekend's utm_source=concierge campaign telemetry).
const RESERVED_INBOUND_SOURCES = new Set(['blog', 'concierge']);
const TWO_PART_CCTLDS = new Set([
	'co.kr',
	'or.kr',
	'go.kr',
	'ne.kr',
	'ac.kr',
	'co.uk',
	'org.uk',
	'com.au',
	'co.jp',
	'ne.jp',
]);

const CURATED_REFERRERS: Array<[string, string]> = [
	['potreroview.net', 'potrero_view'],
	['sf.gazetteer.co', 'gazetteer_sf'],
	['gazetteer.co', 'gazetteer_sf'],
	['eddies-list.com', 'eddies_list'],
	['eddieslist.substack.com', 'eddies_list'],
	['substack.com', 'substack'],
	['reddit.com', 'reddit'],
	['redd.it', 'reddit'],
	['news.ycombinator.com', 'hn'],
	['naver.com', 'naver'],
	['brunch.co.kr', 'brunch'],
	['daum.net', 'daum'],
	['bing.com', 'bing'],
	['duckduckgo.com', 'duckduckgo'],
	['perplexity.ai', 'perplexity'],
	['chatgpt.com', 'chatgpt'],
];

let memoryAttribution: BlogAttribution | null = null;

export function sanitizeToken(raw: unknown): string | null {
	if (typeof raw !== 'string') return null;
	const normalized = raw.trim().toLowerCase();
	return TOKEN_RE.test(normalized) ? normalized : null;
}

function hostMatches(hostname: string, domain: string): boolean {
	return hostname === domain || hostname.endsWith(`.${domain}`);
}

export function mapReferrerToSource(referrer: string): string | null {
	if (!referrer || typeof referrer !== 'string') return null;
	let parsed: URL;
	try {
		parsed = new URL(referrer);
	} catch {
		return null;
	}
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;

	const host = parsed.hostname.toLowerCase().replace(/^(?:www\.|m\.)+/, '');
	if (!host || IPV4_RE.test(host) || host.includes(':')) return null;

	if (
		host === 'my.zip' ||
		host.endsWith('.my.zip') ||
		host === 'localhost' ||
		host === '127.0.0.1'
	) {
		return null;
	}

	if (GOOGLE_HOST_RE.test(host)) return 'google';

	for (const [domain, label] of CURATED_REFERRERS) {
		if (hostMatches(host, domain)) return label;
	}

	const labels = host.split('.').filter(Boolean);
	if (labels.length < 2) return null;

	const tail2 = labels.slice(-2).join('.');
	const registrable =
		TWO_PART_CCTLDS.has(tail2) && labels.length >= 3
			? labels.slice(-3).join('_')
			: labels.slice(-2).join('_');

	const slug = registrable
		.replace(/[^a-z0-9]+/g, '_')
		.replace(/^_+|_+$/g, '');
	if (!slug) return null;

	return sanitizeToken(`ref_${slug}`.slice(0, 32));
}

export function detectInboundAttribution(
	search: string,
	referrer: string,
): BlogAttribution | null {
	const params = new URLSearchParams(search || '');
	const inboundSource = sanitizeToken(params.get('utm_source')) ?? sanitizeToken(params.get('ref'));
	if (inboundSource && !RESERVED_INBOUND_SOURCES.has(inboundSource)) {
		const inboundMedium = sanitizeToken(params.get('utm_medium')) ?? 'blog_via';
		return { source: inboundSource, medium: inboundMedium };
	}

	const refSource = mapReferrerToSource(referrer);
	if (refSource) {
		return { source: refSource, medium: 'blog_via' };
	}

	return null;
}

export function getOrCaptureAttribution(opts?: {
	search?: string;
	referrer?: string;
	storage?: StorageLike | null;
}): BlogAttribution | null {
	const useDefaultStorage = opts === undefined || opts.storage === undefined;
	const search =
		opts?.search !== undefined
			? opts.search
			: typeof window !== 'undefined'
				? window.location.search
				: '';
	const referrer =
		opts?.referrer !== undefined
			? opts.referrer
			: typeof document !== 'undefined'
				? document.referrer
				: '';

	let storage: StorageLike | null = null;
	if (!useDefaultStorage) {
		storage = opts?.storage ?? null;
	} else if (typeof window !== 'undefined') {
		try {
			storage = window.sessionStorage;
		} catch {
			storage = null;
		}
	}

	if (storage) {
		try {
			const raw = storage.getItem(STORAGE_KEY);
			if (raw) {
				const parsed = JSON.parse(raw) as Partial<BlogAttribution>;
				const source = sanitizeToken(parsed?.source);
				const medium = sanitizeToken(parsed?.medium) ?? 'blog_via';
				if (source && !RESERVED_INBOUND_SOURCES.has(source)) {
					const existing = { source, medium };
					if (useDefaultStorage) memoryAttribution = existing;
					return existing;
				}
			}
		} catch {
			// Ignore storage read or JSON parse errors (private mode / WebViews / corrupt value)
		}
	}

	if (useDefaultStorage && memoryAttribution) {
		return memoryAttribution;
	}

	const detected = detectInboundAttribution(search, referrer);
	if (!detected) return null;

	if (useDefaultStorage) {
		memoryAttribution = detected;
	}
	if (storage) {
		try {
			storage.setItem(STORAGE_KEY, JSON.stringify(detected));
		} catch {
			// Ignore storage write errors (private mode / blocked storage)
		}
	}

	return detected;
}

export function derivePageSlug(pathname: string): string {
	const cleaned = (pathname || '').replace(/^\/+|\/+$/g, '').toLowerCase();
	if (!cleaned) return 'home';
	if (cleaned === 'blog') return 'stories';
	const raw = cleaned.startsWith('blog/') ? cleaned.slice('blog/'.length) : cleaned;
	const slug = raw
		.replace(/[^a-z0-9_-]+/g, '-')
		.replace(/-+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 64);
	return slug || 'home';
}

export function deriveReferralCohort(
	url: URL,
	pathname: string,
	placement: string,
): string {
	const existing = sanitizeToken(url.searchParams.get('r'));
	if (existing) return existing;

	if (placement === 'nav') return 'blog_header';
	if (placement === 'footer') return 'blog_footer';
	if (placement === 'hero' || placement === 'hero_jump' || placement === 'pilot_pill') {
		return 'blog_home';
	}

	const destPath = url.pathname.toLowerCase();
	if (destPath.includes('/kr_11200')) return 'blog_kr_seongsu';
	if (destPath.includes('/kr_11680')) return 'blog_kr_gangnam';
	if (destPath.includes('/kr_41135')) return 'blog_kr_bundang';

	const pagePath = (pathname || '').toLowerCase();
	if (pagePath.includes('/ko/seongsu')) return 'blog_kr_seongsu';
	if (pagePath.includes('/ko/gangnam')) return 'blog_kr_gangnam';
	if (pagePath.includes('/ko/bundang')) return 'blog_kr_bundang';
	if (pagePath === '/ko' || pagePath === '/ko/') return 'blog_ko_home';

	return 'blog_cta';
}

export function applyAttributionToUrl(
	rawHref: string,
	pathname: string,
	attribution: BlogAttribution | null,
): string {
	let url: URL;
	try {
		url = new URL(rawHref);
	} catch {
		return rawHref;
	}

	if (url.protocol !== 'https:' || url.hostname !== 'my.zip') {
		return rawHref;
	}
	if (url.pathname === '/legal' || url.pathname.startsWith('/legal/')) {
		return rawHref;
	}

	const placement =
		sanitizeToken(url.searchParams.get('utm_content')) ??
		sanitizeToken(url.searchParams.get('utm_medium')) ??
		'blog_link';

	const cohort = deriveReferralCohort(url, pathname, placement);
	url.searchParams.set('r', cohort);

	if (!url.searchParams.get('s')) {
		url.searchParams.set('s', 'share');
	}
	url.searchParams.set('utm_campaign', derivePageSlug(pathname));
	url.searchParams.set('utm_content', placement);

	if (attribution) {
		url.searchParams.set('utm_source', attribution.source);
		url.searchParams.set('utm_medium', attribution.medium || 'blog_via');
	} else {
		url.searchParams.set('utm_source', 'blog');
		url.searchParams.set('utm_medium', placement);
	}

	return url.toString();
}

export function canonicalCopyUrl(origin: string, pathname: string): string {
	return `${origin}${pathname}`;
}

export function rewriteOutboundMyZipLinks(
	root: ParentNode,
	pathname: string,
	attribution: BlogAttribution | null,
): void {
	const anchors = root.querySelectorAll<HTMLAnchorElement>('a[href^="https://my.zip"]');
	for (const anchor of anchors) {
		const href = anchor.getAttribute('href');
		if (!href) continue;
		const rewritten = applyAttributionToUrl(href, pathname, attribution);
		if (rewritten !== href) {
			anchor.setAttribute('href', rewritten);
		}
	}
}

export function initBlogAttribution(): BlogAttribution | null {
	if (typeof window === 'undefined' || typeof document === 'undefined') return null;
	const attribution = getOrCaptureAttribution();
	const run = () => rewriteOutboundMyZipLinks(document, window.location.pathname, attribution);
	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', run, { once: true });
	} else {
		run();
	}
	return attribution;
}

export function resetMemoryAttributionForTests(): void {
	memoryAttribution = null;
}
