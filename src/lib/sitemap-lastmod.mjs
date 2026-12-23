import fs from 'node:fs';
import path from 'node:path';

function parseFrontmatterDates(filePath) {
	const raw = fs.readFileSync(filePath, 'utf8');
	const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (!match) return null;

	const fm = match[1];
	const updatedMatch = fm.match(/^updatedDate:\s*['"]?([^'"\r\n]+)['"]?/m);
	const pubMatch = fm.match(/^pubDate:\s*['"]?([^'"\r\n]+)['"]?/m);
	const rawDate = (updatedMatch?.[1] || pubMatch?.[1] || '').trim();
	if (!rawDate) return null;

	const ms = Date.parse(rawDate);
	if (Number.isNaN(ms)) return null;
	return new Date(ms).toISOString();
}

function scanCollectionDates(dirPath, routePrefix) {
	const map = new Map();
	if (!fs.existsSync(dirPath)) return map;

	for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
		if (!entry.isFile() || !/\.(md|mdx)$/i.test(entry.name)) continue;
		const slug = entry.name.replace(/\.(md|mdx)$/i, '');
		const iso = parseFrontmatterDates(path.join(dirPath, entry.name));
		if (iso) {
			map.set(`${routePrefix}${slug}/`, iso);
		}
	}
	return map;
}

function maxIsoDate(dates) {
	let bestMs = -Infinity;
	let bestIso = null;
	for (const iso of dates) {
		const ms = Date.parse(iso);
		if (!Number.isNaN(ms) && ms > bestMs) {
			bestMs = ms;
			bestIso = iso;
		}
	}
	return bestIso;
}

/**
 * Build a deterministic pathname -> ISO lastmod map from content frontmatter
 * and static page dates so sitemap-0.xml always emits accurate <lastmod> values.
 */
export function buildSitemapLastmodMap(rootDir = process.cwd()) {
	const map = new Map();
	const blogDates = scanCollectionDates(path.join(rootDir, 'src/content/blog'), '/blog/');
	const koDates = scanCollectionDates(path.join(rootDir, 'src/content/ko'), '/ko/');

	for (const [route, iso] of blogDates) map.set(route, iso);
	for (const [route, iso] of koDates) map.set(route, iso);

	const latestBlog = maxIsoDate(blogDates.values());
	const latestKo = maxIsoDate(koDates.values());
	const aboutDate = parseAboutUpdatedDate(path.join(rootDir, 'src/pages/about.astro'));

	if (latestBlog) map.set('/blog/', latestBlog);
	if (latestKo) map.set('/ko/', latestKo);
	if (aboutDate) map.set('/about/', aboutDate);

	const latestOverall = maxIsoDate([latestBlog, latestKo, aboutDate].filter(Boolean));
	if (latestOverall) {
		map.set('/', latestOverall);
	}

	return map;
}

function parseAboutUpdatedDate(aboutPath) {
	if (!fs.existsSync(aboutPath)) return null;
	const raw = fs.readFileSync(aboutPath, 'utf8');
	const updated = raw.match(/updatedDate=\{new Date\(['"]([^'"]+)['"]\)\}/);
	const pub = raw.match(/pubDate=\{new Date\(['"]([^'"]+)['"]\)\}/);
	const rawDate = (updated?.[1] || pub?.[1] || '').trim();
	if (!rawDate) return null;
	const ms = Date.parse(rawDate);
	return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

export function resolveSitemapLastmod(urlString, lastmodMap) {
	try {
		const u = new URL(urlString);
		const normalizedPath = u.pathname.endsWith('/') ? u.pathname : `${u.pathname}/`;
		return lastmodMap.get(normalizedPath) ?? lastmodMap.get('/') ?? undefined;
	} catch {
		return undefined;
	}
}
