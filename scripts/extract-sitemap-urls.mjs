import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_INDEXNOW_URLS = 10000;

export function extractSitemapUrls(distDir = 'dist', allowedHost = 'blog.my.zip') {
	if (!fs.existsSync(distDir)) return [];
	const sitemapFiles = fs
		.readdirSync(distDir)
		.filter((f) => /^sitemap-\d+\.xml$/.test(f))
		.sort();
	const seen = new Set();

	for (const file of sitemapFiles) {
		const xml = fs.readFileSync(path.join(distDir, file), 'utf8');
		for (const match of xml.matchAll(/<loc>([^<]+)<\/loc>/gi)) {
			const decoded = match[1]
				.trim()
				.replace(/&amp;/g, '&')
				.replace(/&lt;/g, '<')
				.replace(/&gt;/g, '>')
				.replace(/&quot;/g, '"')
				.replace(/&apos;/g, "'");
			try {
				const u = new URL(decoded);
				if (u.protocol === 'https:' && u.hostname === allowedHost) {
					seen.add(u.toString());
				}
			} catch {
				// Ignore malformed URLs
			}
		}
	}

	return [...seen].slice(0, MAX_INDEXNOW_URLS);
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
	const distDir = process.argv[2] || 'dist';
	const urls = extractSitemapUrls(distDir);
	console.log(`Extracted ${urls.length} blog.my.zip sitemap URL(s) for IndexNow`);
	if (process.env.GITHUB_OUTPUT) {
		fs.appendFileSync(process.env.GITHUB_OUTPUT, `urls=${JSON.stringify(urls)}\n`);
	}
}
