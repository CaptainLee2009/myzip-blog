import type { APIRoute, GetStaticPaths } from 'astro';
import { getCollection, type CollectionEntry } from 'astro:content';
import { renderOgCardPng } from '../../../lib/og';

export const getStaticPaths: GetStaticPaths = async () => {
	const guides = await getCollection('ko');
	return guides.map((guide) => ({
		params: { slug: guide.id },
		props: { guide },
	}));
};

interface Props {
	guide: CollectionEntry<'ko'>;
}

export const GET: APIRoute = async ({ props }) => {
	const { guide } = props as Props;
	const dateLabel = guide.data.pubDate.toLocaleDateString('ko-KR', {
		year: 'numeric',
		month: 'long',
		day: 'numeric',
		timeZone: 'UTC',
	});

	const png = await renderOgCardPng({
		title: guide.data.title,
		description: guide.data.description,
		category: guide.data.localityName,
		dateLabel,
		subtitle: '매일 여는 우리 동네 타임라인',
	});

	return new Response(png, {
		headers: {
			'Content-Type': 'image/png',
			'Cache-Control': 'public, max-age=31536000, immutable',
		},
	});
};
