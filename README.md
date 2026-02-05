# Gov-Flip

A Chrome Extension that analyzes GovDeals.com listings and estimates flip potential using eBay sold data.

## Architecture

```
┌─────────────────┐     ┌─────────────────┐     ┌─────────────────┐
│ Chrome Extension│────▶│ Cloudflare Worker│────▶│  Gemini + Apify │
│   (content.js)  │◀────│   (Hono API)    │◀────│   (AI + Data)   │
└─────────────────┘     └─────────────────┘     └─────────────────┘
```

| Component | Tech | Purpose |
|-----------|------|---------|
| Extension | Manifest V3, Vanilla JS | Scrapes listings, displays results |
| Worker | Cloudflare Workers, Hono | API orchestration, calculations |
| AI | Gemini 2.0 Flash | Identifies items from images/titles |
| Data | Apify eBay Scraper | Fetches sold listing prices |

## Prerequisites

- Node.js 18+
- [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/install-and-update/)
- Google AI Studio API key ([get one](https://aistudio.google.com/app/apikey))
- Apify account + API token ([sign up](https://apify.com/))

## Quick Start

### 1. Deploy the Worker

```bash
cd worker

# Install dependencies
npm install

# Set your API keys as secrets
wrangler secret put GEMINI_API_KEY
# Paste your Google AI Studio key when prompted

wrangler secret put APIFY_TOKEN
# Paste your Apify API token when prompted

# Deploy
npm run deploy
```

Note your worker URL (e.g., `https://gov-flip-worker.USERNAME.workers.dev`).


### 2. Configure the Extension

Edit `extension/content.js` and update line 9:

```javascript
WORKER_URL: 'https://gov-flip-worker.YOUR_SUBDOMAIN.workers.dev/analyze',
```

### 3. Add Icons

Create icon files in `extension/icons/`:
- `icon-16.png`
- `icon-32.png`
- `icon-48.png`
- `icon-128.png`

Or use placeholder icons for testing.

### 4. Load the Extension

1. Open Chrome and navigate to `chrome://extensions`
2. Enable **Developer mode** (toggle in top-right)
3. Click **Load unpacked**
4. Select the `extension/` folder
5. Pin the extension for easy access

### 5. Test It

1. Go to [GovDeals.com](https://www.govdeals.com)
2. Open any listing detail page
3. Click the green **"Scan for Profit"** button (bottom-right)
4. View the profit analysis card (top-right)

## Project Structure

```
gov-flip/
├── extension/
│   ├── manifest.json      # Chrome extension config
│   ├── content.js         # Page scraping & UI
│   ├── background.js      # Service worker
│   ├── styles.css         # Component styles
│   └── icons/             # Extension icons
│
├── worker/
│   ├── src/
│   │   └── index.ts       # Hono API routes
│   ├── wrangler.toml      # Cloudflare config
│   ├── package.json
│   └── tsconfig.json
│
└── README.md
```

## API Reference

### POST /analyze

Analyzes a GovDeals listing and returns profit estimate.

**Request:**
```json
{
  "title": "IT-2024-0892 DELL LAPTOP COMPUTER - AS IS",
  "description": "Working condition unknown",
  "image_url": "https://govdeals.com/photos/123.jpg",
  "current_price": 150
}
```

**Response:**
```json
{
  "item_name": "Dell Latitude 7490 Laptop",
  "quantity": 1,
  "condition": "used",
  "confidence": 0.95,
  "estimated_value": 285.00,
  "profit_margin": 135.00,
  "comparable_sales": 5,
  "current_price": 150
}
```

## Troubleshooting

### "Could not find listing title"

The DOM selectors may not match GovDeals' current markup. Update the selectors in `content.js`:

```javascript
SELECTORS: {
  title: ['h1.your-actual-selector'],
  image: ['img.your-actual-selector'],
  // ...
}
```

Use Chrome DevTools to inspect the page and find the correct selectors.

### Worker returns 500 error

Check your API keys are set correctly:

```bash
cd worker
wrangler secret list
```

Test the worker locally:

```bash
npm run dev
# Then POST to http://localhost:8787/analyze
```

### Gemini can't access image

GovDeals images may require cookies/auth. If so, you'll need to:
1. Fetch the image in the content script
2. Convert to base64
3. Send as `image_base64` instead of `image_url`

### No comparable sales found

- The item may be too niche for eBay data
- Try a more common item to verify the pipeline works
- Check Apify actor logs in your dashboard

## Development

### Local Worker Development

```bash
cd worker
npm run dev
# Runs at http://localhost:8787
```

Update `content.js` to use localhost for testing:
```javascript
WORKER_URL: 'http://localhost:8787/analyze',
```

### Extension Hot Reload

After editing extension files:
1. Go to `chrome://extensions`
2. Click the refresh icon on Gov-Flip
3. Reload the GovDeals page

## Cost Estimates

| Service | Free Tier | Cost After |
|---------|-----------|------------|
| Cloudflare Workers | 100k req/day | $5/mo for 10M req |
| Gemini 2.0 Flash | 1500 req/day | ~$0.0001/req |
| Apify | $5/mo credit | ~$0.25-0.50/1k results |

**Estimated cost per scan:** ~$0.001-0.005

## Future Improvements

- [ ] Cache results to reduce API calls
- [ ] Batch scanning for search result pages
- [ ] Historical price tracking
- [ ] Browser popup with saved scans
- [ ] Support for other auction sites

## License

MIT
