// @ts-check

import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import { defineConfig, fontProviders } from 'astro/config';
import { buildSitemapLastmodMap, resolveSitemapLastmod } from './src/lib/sitemap-lastmod.mjs';

const sitemapLastmodMap = buildSitemapLastmodMap(process.cwd());

// https://astro.build/config
export default defineConfig({
	site: 'https://blog.my.zip',
	output: 'static',
	trailingSlash: 'always',
	integrations: [
		mdx(),
		sitemap({
			serialize(item) {
				const lastmod = resolveSitemapLastmod(item.url, sitemapLastmodMap);
				if (lastmod) {
					item.lastmod = lastmod;
				}
				return item;
			},
		}),
	],
	fonts: [
		{
			provider: fontProviders.local(),
			name: 'Atkinson',
			cssVariable: '--font-atkinson',
			fallbacks: ['sans-serif'],
			options: {
				variants: [
					{
						src: ['./src/assets/fonts/atkinson-regular.woff'],
						weight: 400,
						style: 'normal',
						display: 'swap',
					},
					{
						src: ['./src/assets/fonts/atkinson-bold.woff'],
						weight: 700,
						style: 'normal',
						display: 'swap',
					},
				],
			},
		},
	],
});
