import type { APIRoute } from 'astro';
import { renderOgCardPng } from '../../../lib/og';

export const GET: APIRoute = async () => {
	const png = await renderOgCardPng({
		title: '한국 동네 가이드',
		description: '성수동, 강남구, 분당·판교의 오늘 날씨, 동네 소식, 로컬 스팟을 한 화면에서 봅니다.',
		category: '동네 홈',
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
