import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const blog = defineCollection({
	// Load Markdown and MDX files in the `src/content/blog/` directory.
	loader: glob({ base: './src/content/blog', pattern: '**/*.{md,mdx}' }),
	// Type-check frontmatter using a schema
	schema: ({ image }) =>
		z.object({
			title: z.string(),
			description: z.string(),
			// Transform string to Date object
			pubDate: z.coerce.date(),
			updatedDate: z.coerce.date().optional(),
			heroImage: z.optional(image()),
			category: z.string().optional(),
			ctaZip: z.string().optional(),
			liveEventsZip: z.string().optional(),
		}),
});

const ko = defineCollection({
	loader: glob({ base: './src/content/ko', pattern: '**/*.{md,mdx}' }),
	schema: z.object({
		title: z.string(),
		description: z.string(),
		pubDate: z.coerce.date(),
		updatedDate: z.coerce.date().optional(),
		category: z.string().optional(),
		localityId: z.string(),
		localityName: z.string(),
		regionName: z.string(),
		cohort: z.string(),
		primaryUrl: z.string().url(),
		weekendUrl: z.string().url(),
	}),
});

export const collections = { blog, ko };
