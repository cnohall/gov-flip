import { Hono } from 'hono';
import { cors } from 'hono/cors';

type Bindings = {
  GROQ_API_KEY: string;
  APIFY_TOKEN: string;
};

type AnalyzeRequest = {
  title: string;
  description?: string;
  image_url: string;
  current_price?: number;
};

type ItemIdentification = {
  search_query: string;
  quantity: number;
  confidence: number;
  condition: string;
};

type EbaySoldItem = {
  price?: number | string;
  soldPrice?: number | string;
  salePrice?: number | string;
  shippingPrice?: number | string | null;
  totalPrice?: number | string | null;
  title?: string;
  url?: string;
  soldCurrency?: string;
  endedAt?: string;
  itemId?: string;
};

// eBay final value fee (~13.25% for most categories, rounded)
const EBAY_FEE_RATE = 0.13;

const app = new Hono<{ Bindings: Bindings }>();

// CORS middleware - allow all origins for MVP
app.use('/*', cors({
  origin: '*',
  allowMethods: ['POST', 'GET', 'OPTIONS'],
  allowHeaders: ['Content-Type'],
}));

// Health check — also shows whether secrets are configured
app.get('/', (c) => c.json({
  status: 'ok',
  service: 'gov-flip-worker',
  secrets: {
    GROQ_API_KEY: c.env.GROQ_API_KEY ? `set (${c.env.GROQ_API_KEY.length} chars)` : 'MISSING',
    APIFY_TOKEN: c.env.APIFY_TOKEN ? `set (${c.env.APIFY_TOKEN.length} chars)` : 'MISSING',
  },
}));

// Main analyze endpoint
app.post('/analyze', async (c) => {
  try {
    const body = await c.req.json<AnalyzeRequest>();
    const { title, description, image_url, current_price } = body;

    if (!title || !image_url) {
      return c.json({ error: 'Missing required fields: title, image_url' }, 400);
    }

    // Step 1: Call Groq to identify the item
    const itemResult = await identifyItem(
      c.env.GROQ_API_KEY,
      title,
      description || '',
      image_url
    );

    if (!itemResult.search_query) {
      return c.json({ error: 'Failed to identify item' }, 422);
    }

    // Step 2: Call Apify to get eBay sold data
    const ebayResult = await getEbaySoldData(
      c.env.APIFY_TOKEN,
      itemResult.search_query
    );

    // Step 3: Calculate median sold price
    // Apify returns prices as strings (e.g. "73.08"), so parse them
    const parseNum = (raw: unknown): number | undefined => {
      if (typeof raw === 'string') return parseFloat(raw);
      if (typeof raw === 'number') return raw;
      return undefined;
    };

    const prices = ebayResult.items
      .map((item: EbaySoldItem) => parseNum(item.price ?? item.soldPrice ?? item.salePrice))
      .filter((p): p is number => typeof p === 'number' && !isNaN(p) && p > 0)
      .slice(0, 10);

    const shippingPrices = ebayResult.items
      .map((item: EbaySoldItem) => parseNum(item.shippingPrice))
      .filter((p): p is number => typeof p === 'number' && !isNaN(p) && p >= 0);

    const estimatedValue = prices.length > 0 ? calculateMedian(prices) : 0;
    const avgShipping = shippingPrices.length > 0
      ? shippingPrices.reduce((a, b) => a + b, 0) / shippingPrices.length
      : 0;
    const ebayFees = estimatedValue * EBAY_FEE_RATE;
    const estimatedNet = estimatedValue - ebayFees - avgShipping;
    const profitMargin = current_price
      ? estimatedNet - current_price
      : estimatedNet;

    // Step 4: Return analysis
    const round = (n: number) => Math.round(n * 100) / 100;
    return c.json({
      item_name: itemResult.search_query,
      quantity: itemResult.quantity,
      condition: itemResult.condition,
      confidence: itemResult.confidence,
      estimated_value: round(estimatedValue),
      ebay_fees: round(ebayFees),
      shipping_estimate: round(avgShipping),
      estimated_net: round(estimatedNet),
      profit_margin: round(profitMargin),
      comparable_sales: prices.length,
      current_price: current_price || null,
      _debug: ebayResult._debug,
    });

  } catch (error) {
    console.error('Analyze error:', error);
    return c.json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});

// ============================================
// Groq API Integration (Text-only, fast)
// ============================================

const SYSTEM_PROMPT = `Extract a clean eBay search query from this auction listing. Return JSON:
{"search_query":"...","quantity":1,"confidence":0.8,"condition":"used"}

Rules:
- search_query: Brand + Model + Year (for vehicles). Max 6 words. Remove inventory codes/jargon.
- Vehicles MUST include year: "2019 Ford F-150" not "Ford F-150"
- quantity: Number of items (default 1)
- confidence: 0.0-1.0 (0.9 if year+model clear, 0.5 if generic)
- condition: new/like_new/used/for_parts/unknown

Return ONLY the JSON object.`;

async function identifyItem(
  apiKey: string,
  title: string,
  description: string,
  _imageUrl: string // kept for API compatibility, not used
): Promise<ItemIdentification> {
  // Use text-only mode for speed (~2-3s vs 40s with images)
  const userContent = description
    ? `Title: ${title}\nDescription: ${description.slice(0, 500)}`
    : `Title: ${title}`;

  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userContent },
      ],
      temperature: 0.1,
      max_tokens: 150,
      response_format: { type: 'json_object' },
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Groq API error: ${response.status} - ${errorText}`);
  }

  const data = await response.json() as {
    choices?: Array<{
      message?: { content?: string };
    }>;
  };

  const text = data.choices?.[0]?.message?.content;
  if (!text) {
    throw new Error('No response from Groq');
  }

  return JSON.parse(text) as ItemIdentification;
}

// ============================================
// Apify eBay Scraper Integration
// ============================================

type EbayResult = {
  items: EbaySoldItem[];
  _debug: {
    status: number;
    itemCount: number;
    rawSample: unknown;
    error?: string;
    tokenLength?: number;
    tokenPrefix?: string;
  };
};

async function getEbaySoldData(
  apiToken: string,
  searchQuery: string
): Promise<EbayResult> {
  // Real Apify actor for eBay sold listings: https://apify.com/caffein.dev/ebay-sold-listings
  const actorId = 'caffein.dev~ebay-sold-listings';
  const token = apiToken.trim();
  const url = `https://api.apify.com/v2/acts/${actorId}/run-sync-get-dataset-items?token=${token}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      keyword: searchQuery,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    console.error(`Apify error: ${response.status} - ${errorText}`);
    return {
      items: [],
      _debug: { status: response.status, itemCount: 0, rawSample: null, error: errorText.slice(0, 500), tokenLength: token.length, tokenPrefix: token.slice(0, 10) },
    };
  }

  const data = await response.json();

  if (!Array.isArray(data)) {
    return {
      items: [],
      _debug: { status: response.status, itemCount: 0, rawSample: data },
    };
  }

  return {
    items: data as EbaySoldItem[],
    _debug: {
      status: response.status,
      itemCount: data.length,
      // Return first item so we can see the actual field names
      rawSample: data.length > 0 ? data[0] : null,
    },
  };
}

// ============================================
// Utility Functions
// ============================================

function calculateMedian(numbers: number[]): number {
  if (numbers.length === 0) return 0;

  const sorted = [...numbers].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);

  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

export default app;
