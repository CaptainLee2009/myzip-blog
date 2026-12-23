import sharp from 'sharp';

export interface OgCardOptions {
	title: string;
	description: string;
	category?: string;
	dateLabel?: string;
	subtitle?: string;
}

const OG_FONT_STACK =
	"Noto Sans CJK KR, Apple SD Gothic Neo, Malgun Gothic, DejaVu Sans, Liberation Sans, Arial, Helvetica, sans-serif";

function escapeXml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

function isWideChar(codePoint: number): boolean {
	return (
		(codePoint >= 0x1100 && codePoint <= 0x11ff) || // Hangul Jamo
		(codePoint >= 0x3000 && codePoint <= 0x303f) || // CJK Symbols & Punctuation
		(codePoint >= 0x3130 && codePoint <= 0x318f) || // Hangul Compatibility Jamo
		(codePoint >= 0x4e00 && codePoint <= 0x9fff) || // CJK Unified Ideographs
		(codePoint >= 0xac00 && codePoint <= 0xd7af) || // Hangul Syllables
		(codePoint >= 0xff01 && codePoint <= 0xff60) // Fullwidth Forms
	);
}

export function visualWidth(text: string): number {
	let width = 0;
	for (const ch of text) {
		const cp = ch.codePointAt(0) ?? 0;
		width += isWideChar(cp) ? 1.8 : 1;
	}
	return width;
}

function truncateAtWord(text: string, maxUnits: number): string {
	if (visualWidth(text) <= maxUnits) return text;
	let width = 0;
	let sliced = '';
	for (const ch of text) {
		const w = isWideChar(ch.codePointAt(0) ?? 0) ? 1.8 : 1;
		if (width + w > maxUnits - 1) break;
		sliced += ch;
		width += w;
	}
	const lastSpace = sliced.lastIndexOf(' ');
	const base = lastSpace > Math.floor(sliced.length * 0.6) ? sliced.slice(0, lastSpace) : sliced;
	return `${base.replace(/[,;:\-—]+$/, '').trimEnd()}…`;
}

function splitLongToken(token: string, maxUnits: number): string[] {
	if (visualWidth(token) <= maxUnits) return [token];
	const chunks: string[] = [];
	let chunk = '';
	let width = 0;

	for (const ch of token) {
		const w = isWideChar(ch.codePointAt(0) ?? 0) ? 1.8 : 1;
		if (chunk && width + w > maxUnits) {
			chunks.push(chunk);
			chunk = ch;
			width = w;
		} else {
			chunk += ch;
			width += w;
		}
	}

	if (chunk) chunks.push(chunk);
	return chunks;
}

export function wrapLines(text: string, maxUnits: number, maxLines: number): string[] {
	const rawWords = text.trim().split(/\s+/).filter(Boolean);
	if (rawWords.length === 0 || maxLines <= 0) return [];

	const lines: string[] = [];
	let current = '';

	for (let i = 0; i < rawWords.length; i++) {
		const word = rawWords[i];

		if (lines.length === maxLines - 1) {
			const remaining = current ? [current, ...rawWords.slice(i)].join(' ') : rawWords.slice(i).join(' ');
			lines.push(truncateAtWord(remaining, maxUnits));
			return lines;
		}

		if (visualWidth(word) > maxUnits) {
			if (current) {
				lines.push(current);
				current = '';
				if (lines.length === maxLines - 1) {
					const remaining = rawWords.slice(i).join(' ');
					lines.push(truncateAtWord(remaining, maxUnits));
					return lines;
				}
			}

			const chunks = splitLongToken(word, maxUnits);
			for (let c = 0; c < chunks.length; c++) {
				const chunk = chunks[c];
				if (lines.length === maxLines - 1) {
					const tailChunks = chunks.slice(c).join('');
					const tailWords = rawWords.slice(i + 1);
					const remaining = tailWords.length > 0 ? `${tailChunks} ${tailWords.join(' ')}` : tailChunks;
					lines.push(truncateAtWord(remaining, maxUnits));
					return lines;
				}
				if (c < chunks.length - 1) {
					lines.push(chunk);
				} else {
					current = chunk;
				}
			}
			continue;
		}

		const candidate = current ? `${current} ${word}` : word;
		if (visualWidth(candidate) <= maxUnits) {
			current = candidate;
		} else {
			lines.push(current);
			current = word;
		}
	}

	if (current && lines.length < maxLines) {
		lines.push(truncateAtWord(current, maxUnits));
	}

	return lines.slice(0, maxLines);
}

export async function renderOgCardPng({
	title,
	description,
	category = 'Dispatches',
	dateLabel = 'my.zip',
	subtitle = 'Hyper-local Agentic Timeline',
}: OgCardOptions): Promise<Uint8Array> {
	const titleLines = wrapLines(title, 30, 3);
	const descLines = wrapLines(description, 72, 2);

	const titleStartY = 215;
	const titleLineHeight = 68;
	const descStartY = titleStartY + titleLines.length * titleLineHeight + 22;
	const descLineHeight = 36;

	const rawCategory = truncateAtWord(category.toUpperCase().trim(), 24);
	const safeCategory = escapeXml(rawCategory);
	const badgeWidth = Math.max(124, Math.min(380, Math.round(visualWidth(rawCategory) * 11 + 44)));
	const safeDate = escapeXml(dateLabel);
	const safeSubtitle = escapeXml(subtitle);

	const titleSpans = titleLines
		.map(
			(line, idx) =>
				`<text x="84" y="${titleStartY + idx * titleLineHeight}" font-family="${OG_FONT_STACK}" font-size="54" font-weight="700" fill="#0f172a">${escapeXml(line)}</text>`,
		)
		.join('\n  ');

	const descSpans = descLines
		.map(
			(line, idx) =>
				`<text x="84" y="${descStartY + idx * descLineHeight}" font-family="${OG_FONT_STACK}" font-size="25" font-weight="400" fill="#475569">${escapeXml(line)}</text>`,
		)
		.join('\n  ');

	const svg = `<svg width="1200" height="630" viewBox="0 0 1200 630" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" />
      <stop offset="100%" stop-color="#f1f5f9" />
    </linearGradient>
    <linearGradient id="accentBar" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#2563eb" />
      <stop offset="100%" stop-color="#1d4ed8" />
    </linearGradient>
  </defs>

  <rect width="1200" height="630" fill="url(#bgGrad)" />
  <rect x="0" y="0" width="16" height="630" fill="url(#accentBar)" />

  <circle cx="1120" cy="96" r="140" fill="#eff6ff" />
  <circle cx="1145" cy="115" r="76" fill="#dbeafe" />

  <rect x="84" y="64" width="46" height="46" rx="12" fill="#2563eb" />
  <text x="107" y="96" text-anchor="middle" font-family="${OG_FONT_STACK}" font-size="26" font-weight="700" fill="#ffffff">M</text>
  <text x="146" y="96" font-family="${OG_FONT_STACK}" font-size="26" font-weight="700" fill="#0f172a">MyZip Blog</text>

  <rect x="314" y="69" width="${badgeWidth}" height="36" rx="18" fill="#eff6ff" stroke="#bfdbfe" stroke-width="1.5" />
  <text x="${314 + Math.round(badgeWidth / 2)}" y="93" text-anchor="middle" font-family="${OG_FONT_STACK}" font-size="16" font-weight="700" fill="#2563eb" letter-spacing="1.2">${safeCategory}</text>

  ${titleSpans}
  ${descSpans}

  <line x1="84" y1="534" x2="1116" y2="534" stroke="#cbd5e1" stroke-width="1.5" />
  <text x="84" y="576" font-family="${OG_FONT_STACK}" font-size="22" font-weight="700" fill="#2563eb">blog.my.zip</text>
  <text x="232" y="576" font-family="${OG_FONT_STACK}" font-size="21" font-weight="400" fill="#64748b">·  ${safeSubtitle}</text>
  <text x="1116" y="576" text-anchor="end" font-family="${OG_FONT_STACK}" font-size="21" font-weight="700" fill="#475569">${safeDate}</text>
</svg>`;

	const pngBuffer = await sharp(Buffer.from(svg))
		.png({ compressionLevel: 9, palette: false })
		.toBuffer();

	return new Uint8Array(pngBuffer);
}
