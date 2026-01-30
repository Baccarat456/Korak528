// Government Tender Scraper (Cheerio + optional Playwright)
// - Crawl public procurement/tender portals, extract tender metadata and linked documents (PDF).
// - Saves structured items to Dataset and raw pages/documents to Key-Value store.

import { Actor } from 'apify';
import { CheerioCrawler, PlaywrightCrawler, Dataset, KeyValueStore } from 'crawlee';

await Actor.init();

const input = (await Actor.getInput()) ?? {};
const {
  startUrls = ['https://www.example-gov-procurements.gov/opportunities'],
  keywords = [],
  country = '',
  dateFrom = '',
  dateTo = '',
  maxRequestsPerCrawl = 1000,
  useBrowser = false,
  downloadDocuments = true,
  followInternalOnly = true,
  concurrency = 10,
} = input;

const dataset = await Dataset.open();
const kv = await KeyValueStore.open();
const proxyConfiguration = await Actor.createProxyConfiguration();

// Utilities
function resolveUrl(base, href) {
  try { return new URL(href, base).toString(); } catch (e) { return null; }
}
function encodeKey(prefix, u) {
  return `${prefix}${encodeURIComponent(u)}`;
}
function parseDateFromText(s) {
  if (!s) return null;
  const m = s.match(/(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  const mm = s.match(/(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})/);
  if (mm) return mm[0];
  return null;
}
function extractCurrencyAndValue(s) {
  if (!s) return { value: '', currency: '' };
  const m = s.match(/([£$€]|[A-Z]{3})\s?([\d,]+(?:\.\d+)?)/);
  if (m) return { currency: m[1], value: m[2].replace(/,/g, '') };
  return { value: '', currency: '' };
}

// Document downloader: store bytes in KV; return KV key
async function downloadAndStore(url, filenameHint = '') {
  try {
    const res = await fetch(url, { method: 'GET', redirect: 'follow' });
    if (!res.ok) return { ok: false, status: res.status };
    const buf = Buffer.from(await res.arrayBuffer());
    const key = `documents/${encodeURIComponent(filenameHint || url)}`;
    await kv.setValue(key, buf, { contentType: 'application/pdf' });
    return { ok: true, key, size: buf.length };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// Heuristics: determine if page is a tender detail page
function looksLikeTenderPage(url, $) {
  const path = (url || '').toLowerCase();
  if (path.includes('/tenders') || path.includes('/opportunity') || path.includes('/procurement') || path.includes('/notice')) return true;
  const body = ($ && $.text && $.text().toLowerCase()) || '';
  if (body.includes('closing date') || body.includes('deadline') || body.includes('tender reference') || body.includes('procurement')) return true;
  return false;
}

// Extract details from a tender detail page (Cheerio)
async function extractTenderFromCheerio({ request, $, log }) {
  const url = request.loadedUrl ?? request.url;
  log.info('Extracting tender (cheerio)', { url });

  // Title heuristics
  const title = $('h1, .tender-title, .opportunity-title').first().text().trim() || $('meta[property="og:title"]').attr('content') || '';

  // Tender ID / reference
  let tenderId = '';
  tenderId = $('[class*="reference"], [id*="reference"], .tender-ref, .tender-id').first().text().trim() || tenderId;
  if (!tenderId) {
    const text = $('body').text();
    const m = text.match(/(Tender\s+No\.?|Reference|Ref:)\s*([A-Z0-9\-\/]+)/i);
    if (m) tenderId = m[2];
  }

  // Agency / buyer
  const agency = $('.agency, .buyer, .procuring-entity, .organisation').first().text().trim() || $('meta[name="author"]').attr('content') || '';

  // Dates
  const publishedText = $('*[class*="pub"], *:contains("Published"), time').filter((i, el) => $(el).text().toLowerCase().includes('published') || $(el).attr('datetime')).first().text() || $('time').first().attr('datetime') || '';
  const published_at = parseDateFromText(publishedText) || '';
  const closingText = $('*:contains("Closing"), *:contains("Deadline"), time').filter((i, el) => $(el).text().toLowerCase().includes('closing') || $(el).text().toLowerCase().includes('deadline')).first().text() || '';
  const closing_at = parseDateFromText(closingText) || '';

  // Estimated value
  const valueText = $('*:contains("Estimated value"), *:contains("Budget"), .value, .estimated-value').filter((i, el) => $(el).text().toLowerCase().includes('estimated') || $(el).text().match(/[$€£]/)).first().text() || '';
  const { value: estimated_value, currency } = extractCurrencyAndValue(valueText || $('body').text());

  // Procurement method
  const procurement_method = $('*:contains("Procedure"), *:contains("Procurement method"), .procurement-method').filter((i, el) => $(el).text().toLowerCase().includes('procedure') || $(el).text().toLowerCase().includes('method')).first().text().trim() || '';

  // Description/snippet
  const description = $('meta[name="description"]').attr('content') || $('article, .description, .tender-description p').first().text().trim() || '';

  // Contact info
  const contact = $('.contact, .contact-details, .contact-info').first().text().trim() || '';

  // Documents: find pdf links
  const documents = [];
  $('a[href]').each((i, el) => {
    const href = $(el).attr('href') || '';
    if (!href) return;
    const abs = resolveUrl(url, href);
    if (!abs) return;
    if (abs.toLowerCase().endsWith('.pdf') || /document|tender|specification|terms|addendum/i.test((el && $(el).text()) || '')) {
      documents.push({ url: abs, text: $(el).text().trim() });
    }
  });

  // Keyword tagging
  const bodyText = $('body').text().toLowerCase();
  const matchedKeywords = [];
  for (const k of (keywords || [])) {
    if (k && bodyText.includes(k.toLowerCase())) matchedKeywords.push(k);
  }

  // Save documents to KV if requested (non-blocking)
  const downloaded = [];
  if (downloadDocuments && documents.length) {
    for (const doc of documents.slice(0, 10)) {
      try {
        const d = await downloadAndStore(doc.url, `${tenderId || title}`.slice(0, 80));
        downloaded.push(Object.assign({}, doc, d));
      } catch (e) {
        log.warning('Document download error', { url: doc.url, error: e.message });
      }
    }
  }

  const record = {
    tender_id: tenderId || '',
    title: title || '',
    agency: agency || '',
    published_at: published_at || '',
    closing_at: closing_at || '',
    estimated_value: estimated_value || '',
    currency: currency || '',
    procurement_method: procurement_method || '',
    description: description || '',
    contact: contact || '',
    documents: documents.map(d => d.url),
    downloaded_documents: downloaded,
    matched_keywords: matchedKeywords,
    url,
    extracted_at: new Date().toISOString()
  };

  await dataset.pushData(record);

  // Save raw page extraction to KV for audit
  try {
    await kv.setValue(encodeKey('pages/', url), { url, record, html: $.html().slice(0, 100000) }, { contentType: 'application/json' });
  } catch (e) {
    log.warning('Failed to save page to KV', { url, error: e.message });
  }
}

// Listing page handler: find likely tender links and enqueue
async function listingHandler({ request, $, enqueueLinks, log }) {
  const url = request.loadedUrl ?? request.url;
  log.info('Processing listing', { url });

  await enqueueLinks({
    globs: ['**/*tender*', '**/*procure*', '**/*opportunit*', '**/*notice*', '**/*award*'],
    transformRequestFunction: (r) => {
      if (followInternalOnly) {
        try {
          const startHost = request.userData.startHost || new URL(request.url).host;
          if (new URL(r.url).host !== startHost) return null;
        } catch (e) { return null; }
      }
      return r;
    }
  });

  // Optional: try to parse rows with date thresholds and immediate details
  const rows = $('a[href*="tender"], a[href*="notice"], a[href*="/opportunities/"]').map((i, el) => {
    const href = $(el).attr('href');
    return resolveUrl(url, href);
  }).get().filter(Boolean);

  for (const r of Array.from(new Set(rows)).slice(0, 200)) {
    try {
      await enqueueLinks({ requests: [{ url: r, userData: { startHost: request.userData.startHost } }] });
    } catch (e) {
      log.warning('Enqueue failed', { url: r, error: e.message });
    }
  }
}

// Choose crawler mode
if (!useBrowser) {
  const crawler = new CheerioCrawler({
    proxyConfiguration,
    maxRequestsPerCrawl,
    maxConcurrency: concurrency,
    async requestHandler(ctx) {
      const { request, $, enqueueLinks, log } = ctx;
      const url = request.loadedUrl ?? request.url;
      if (looksLikeTenderPage(url, $)) {
        await extractTenderFromCheerio(ctx);
      } else {
        await listingHandler(ctx);
      }
    }
  });

  const startRequests = (startUrls || []).map((u) => {
    try { const p = new URL(u); return { url: u, userData: { startHost: p.host } }; } catch { return { url: u, userData: {} }; }
  });

  await crawler.run(startRequests);
} else {
  const crawler = new PlaywrightCrawler({
    launchContext: {},
    maxRequestsPerCrawl,
    async requestHandler(ctx) {
      const { page, request, enqueueLinks, log } = ctx;
      const url = request.loadedUrl ?? request.url;
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      const html = await page.content();
      const cheerio = (await import('cheerio'));
      const $ = cheerio.load(html);
      if (looksLikeTenderPage(url, $)) {
        await extractTenderFromCheerio({ request, $, log });
      } else {
        await listingHandler({ request, $, enqueueLinks, log });
      }
    }
  });

  const startRequests = (startUrls || []).map((u) => {
    try { const p = new URL(u); return { url: u, userData: { startHost: p.host } }; } catch { return { url: u, userData: {} }; }
  });

  await crawler.run(startRequests);
}

await Actor.exit();
