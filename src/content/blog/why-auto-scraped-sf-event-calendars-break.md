---
title: 'Why Auto-Scraped SF Event Calendars Break: Lessons from Auditing 94107 & 94102'
description: 'What we learned hand-auditing 21 upcoming San Francisco events across SoMa, Dogpatch, Hayes Valley, and Civic Center — and why automated neighborhood scrapers lose resident trust.'
pubDate: '2026-11-28'
updatedDate: '2026-12-22'
heroImage: '../../assets/neighborhood.jpg'
category: 'Field Notes'
ctaZip: '94107'
---

When we started building [MyZip](https://my.zip?r=blog_cta&s=share&utm_source=blog&utm_medium=data_essay), the obvious engineering move for neighborhood events was automation: point a cron job at public `.ics` calendars, Meetup feeds, and event platforms, geocode the venues, and fill every San Francisco ZIP code overnight.

We tried it. Within a week, we shut the automated importer off and switched to hand-curated Monday and Thursday drops across our two San Francisco pilot ZIP codes — **`94107`** (SoMa, Potrero Hill, Dogpatch) and **`94102`** (Hayes Valley, Civic Center).

Auditing **21 live upcoming events** (9 in `94107` and 12 in `94102`) for our late-November / early-December schedule exposed four concrete reasons automated local calendars quietly break trust with real neighbors.

## 1. ZIP boundaries do not match neighborhood labels

People say "Mission Bay" and assume `94107`. In reality, the eastern half of Mission Bay — including UCSF's **Genentech Hall** — sits in **`94158`**. When we audited our Monday `94107` drop, we caught an *AI for Science* event at UCSF Genentech Hall that an aggregator tagged as `94107` because the description mentioned Mission Bay. We dropped it rather than lie about the ZIP code.

The same boundary trap repeats in **`94102`**, where Civic Center, Hayes Valley, and parts of the Geary corridor sit blocks away from `94103` and `94109`. Keyword-based scrapers match neighborhood nicknames ("SoMa", "Civic Center", "Mission Bay") instead of verifying the street address — and once a resident clicks two listings that turn out to be a 25-minute Muni ride away, they stop trusting the board.

## 2. Public `.ics` feeds mangle venues, dates, and duplicates

Municipal and Community Benefit District `.ics` feeds look clean on paper until you parse them at scale:

- **Timezone drift:** Recurring events frequently mix floating local timestamps with UTC `Z` stamps, shifting a Thursday 5:00 PM museum night into Friday morning.
- **Duplicate amplification:** Civic anchors like the **Civic Center Plaza Tree Lighting** (Wed Dec 2) and **Asian Art Museum's Mahjong & Mocktails** (Thu Dec 3) appear across city portals, museum feeds, and district roundups with slightly different titles and venue strings. Without strict deduplication, automated jobs double-post the exact same evening.
- **Broken venue strings:** Multi-line `LOCATION` fields concatenate room numbers, cross-streets, and Zoom URLs into unparseable strings that break map links and rich search snippets.

## 3. Major event platforms either hide addresses or block republishing

Even when a scraper tries to pull from modern RSVP platforms, the ecosystem fights back:

- **Hidden street addresses:** Many Meetup listings omit the physical street address until a user signs in and RSVPs, making accurate ZIP verification impossible without manual organizer lookup.
- **Terms-of-service walls:** Modern invite platforms like Luma restrict automated scraping and republishing. Respecting organizer rights means linking straight to verified non-platform official pages — like `explorehayesvalley.org`, `pcfma.org`, `sfmcd.org`, `playground-sf.org`, and `sf.aitinkerers.org` — and writing original plain-English summaries rather than copying descriptions verbatim.

## 4. Volume kills neighborhood feeds faster than emptiness

An empty neighborhood feed fails on the first visit, but an **over-automated feed fails permanently**.

In hyper-local communities, there is a narrow healthy band: roughly **5 to 8 curated items per week spread across 3 or more days**. Once automated scrapers flood a ZIP timeline past **12 to 15 unanswered bot posts a week** — mixing repetitive recurring classes, paid webinar spam, and out-of-ZIP listings — real residents stop scanning and never post their own block gatherings.

In our live `94107` and `94102` pilot right now, holding the weekly window to **5–8 verified local events** produces a completely different reading experience:
- In **`94107`**, a builder on Brannan or Townsend sees **Omarchy SF @ Cloudflare** (`101 Townsend St`) and **Agentic AI Year in Review @ GitHub** (`275 Brannan St`) right next to Dogpatch's **Free First Thursday at the Museum of Craft and Design** (`2569 3rd St`), **PlayGround at Potrero Stage** (`1695 18th St`), and the **22nd Street Dogpatch Holiday Market** — without wading through 40 citywide promos.
- In **`94102`**, a Hayes Valley or Civic Center resident sees **Civic Center Plaza Tree Lighting**, **AI Tinkerers Agent Infrastructure Night** (`466 Geary St`), the **36th Annual Hayes Valley Holiday Stroll**, and the **Saturday Farmers' Market** (`450 Hayes St`) in a single 30-second scan.

## What actually works instead

Automation is great for **freshness and distribution** — syncing our verified Firestore inventory to these [living 94107](/blog/sf-events-pilot-94107/) and [94102](/blog/sf-events-hayes-valley-94102/) hub pages twice a week, generating crisp `1200×630` share cards, and notifying search engines via IndexNow when new drops go live.

But **editorial judgment still belongs to humans**: checking the actual ZIP code of every venue, verifying that the official organizer link returns `200`, summarizing why a neighbor should care in two sentences, and sending traffic straight to the host's own RSVP page.

If you curate events for San Francisco or run a recurring meetup in `94107` or `94102`, browse the live neighborhood timelines on [my.zip/us/94107](https://my.zip/us/94107?r=blog_cta&s=share&utm_source=blog&utm_medium=data_essay) or [my.zip/us/94102](https://my.zip/us/94102?r=blog_cta&s=share&utm_source=blog&utm_medium=data_essay) — zero login wall, and every card points back to the organizer.
