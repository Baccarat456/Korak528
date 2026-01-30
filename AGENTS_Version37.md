# Government Tender Scraper — AGENTS

This Actor discovers and extracts public tender/procurement notices from government portals and stores structured metadata + documents.

Key features
- RSS/portal start URLs support.
- CheerioCrawler (fast) and PlaywrightCrawler (for JS-heavy portals).
- Tender detection heuristics and detail extraction.
- Optional PDF/document download to Key-Value store for later parsing.
- Dataset view with essential fields and K-V storage for raw pages/documents.

Quick local setup
1) Create project directory and paste files into the corresponding paths.
2) Install dependencies:
   - npm install
3) Run locally:
   - apify run

Legal & operational notes
- Confirm terms-of-use of each procurement portal before scraping. Many government sites allow republication of public procurement data, but check local rules.
- For portals requiring login or restricted access, obtain official API access or permission rather than scraping.
- Downloading many documents increases storage and bandwidth — monitor your usage and respect rate limits.

Recommended next improvements (pick one)
- Add PDF parsing (pdf-parse or Tika) to extract structured fields from attached specifications.
- Add portal-specific parsers (EU TED, US SAM.gov, GOV.UK Contracts Finder, local e-procurement portals) for higher accuracy.
- Add incremental/incremental-sitemap mode (only crawl new/changed tenders using sitemap/lastmod or saved snapshots).
- Add normalized canonical tender IDs and deduplication across sources.
- Add a webhook/alert when high-value tenders matching keywords appear.

If you'd like, I can implement one of these improvements now — tell me which and I’ll add it (e.g., PDF parsing, SAM.gov/TED connector, incremental mode, or alerts).