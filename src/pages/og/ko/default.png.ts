import type { APIRoute } from 'astro';
import { renderOgCardPng } from '../../../lib/og';

export const GET: APIRoute = async () => {
	const png = await renderOgCardPng({
		title: '한국 동네 생활 가이드',
		description:
			'성수동, 강남구, 분당·판교 주민을 위한 매일의 동네 홈 — 날씨·초미세먼지, 동네 소식, 로컬 카페·식당, 팝업과 주말 코스까지.',
		category: '동네 생활 홈',
		dateLabel: 'my.zip',
		subtitle: '매일 여는 우리 동네 타임라인',
	});

	return new Response(png, {
		headers: {
			'Content-Type': 'image/png',
			'Cache-Control': 'public, max-age=31536000, immutable',
		},
	});
};
