// ============================================
// Gov-Flip Content Script
// ============================================

(function() {
  'use strict';

  // Configuration - Update WORKER_URL after deploying
  const CONFIG = {
    WORKER_URL: 'https://gov-flip-worker.propsync.workers.dev/analyze',

    // Set to true to log selector matches to console (helps find correct selectors)
    DEBUG: true,

    // DOM Selectors - Ordered by likelihood. First match wins.
    // GovDeals uses Bootstrap + custom IDs. Patterns observed: #result_col_X, #boxx_row
    // Run with DEBUG=true and check console to find working selectors for your pages.
    SELECTORS: {
      // Main listing title - item detail page
      title: [
        // GovDeals specific patterns (validate these on real pages)
        '#asset_title',
        '#item_title',
        '.asset-title',
        '#header_asset_title',
        // Common fallbacks
        'h1.title',
        'h1[itemprop="name"]',
        '.detail-title h1',
        '.item-header h1',
        'h1'
      ],
      // Primary listing image
      image: [
        // GovDeals gallery patterns
        '#main_photo img',
        '#asset_photo img',
        '.photo-main img',
        '#photo_container img',
        '.asset-photos img:first-child',
        // Lightbox/gallery patterns
        'a.highslide img',
        '[data-gallery] img:first-child',
        '.gallery img:first-child',
        // Generic fallbacks
        '.detail-image img',
        'img[src*="photos"]',
        'img[src*="image"]'
      ],
      // Current price/bid element
      price: [
        // GovDeals confirmed (try multiple element types)
        'span.currentBid',
        'div.currentBid',
        '.currentBid',
        '#currentBid',
        // Knockout.js data-bind patterns (common in auction sites)
        '[data-bind*="currentBid"]',
        '[data-bind*="CurrentBid"]',
        '[data-bind*="currentPrice"]',
        // GovDeals other patterns
        '#bid_price',
        '#current_bid',
        '#high_bid',
        '.bid-price',
        '.current-bid-amount',
        // Common patterns
        '[itemprop="price"]',
        '.price-current',
        '.bid-amount'
      ],
      // Description text
      description: [
        '.description-body',
        '#asset_description',
        '#item_description',
        '.asset-description',
        '.item-details',
        '#details_container',
        '[itemprop="description"]',
        '.description-text'
      ]
    }
  };

  // State
  let isAnalyzing = false;
  let cardElement = null;
  let buttonElement = null;

  // ============================================
  // DOM Helpers
  // ============================================

  /**
   * Try multiple selectors until one matches
   */
  function querySelector(selectors, label = 'element') {
    for (const selector of selectors) {
      const el = document.querySelector(selector);
      if (el) {
        if (CONFIG.DEBUG) {
          console.log(`[Gov-Flip] ✓ Found ${label} with: "${selector}"`);
        }
        return el;
      }
    }
    if (CONFIG.DEBUG) {
      console.log(`[Gov-Flip] ✗ No match for ${label}. Tried:`, selectors);
    }
    return null;
  }

  /**
   * Check if we're on a listing detail page (not search/browse/landing)
   * GovDeals listing URLs contain fa=Main.Item or itemid= in the query string
   */
  function isListingPage() {
    const url = window.location.href;
    const urlLower = url.toLowerCase();

    // GovDeals specific patterns - must match URL structure, not just any page with a title
    const isGovDealsListing =
      urlLower.includes('fa=main.item') ||
      urlLower.includes('itemid=') ||
      urlLower.includes('/asset/') ||
      urlLower.includes('/listing/') ||
      urlLower.includes('/item/');

    // Explicitly exclude known non-listing pages
    const isExcludedPage =
      urlLower.includes('fa=main.home') ||
      urlLower.includes('fa=main.search') ||
      urlLower.includes('fa=main.browse') ||
      urlLower.endsWith('govdeals.com/') ||
      urlLower.endsWith('govdeals.com');

    return isGovDealsListing && !isExcludedPage;
  }

  // ============================================
  // Scraping Functions
  // ============================================

  function scrapeListingData() {
    if (CONFIG.DEBUG) {
      console.log('[Gov-Flip] Scraping listing data...');
      console.log('[Gov-Flip] Current URL:', window.location.href);
    }

    // Get title
    const titleEl = querySelector(CONFIG.SELECTORS.title, 'title');
    const title = titleEl?.textContent?.trim() || '';

    // Get image URL
    const imageEl = querySelector(CONFIG.SELECTORS.image, 'image');
    let imageUrl = imageEl?.src || imageEl?.getAttribute('data-src') || '';

    // Ensure absolute URL
    if (imageUrl && !imageUrl.startsWith('http')) {
      imageUrl = new URL(imageUrl, window.location.origin).href;
    }

    // Get current price (optional)
    let priceEl = querySelector(CONFIG.SELECTORS.price, 'price');
    let currentPrice = null;

    if (priceEl) {
      // Try multiple ways to extract the price value
      let rawPrice = null;

      // 1. Check data attributes first (most reliable)
      rawPrice = priceEl.getAttribute('data-value')
              || priceEl.getAttribute('data-price')
              || priceEl.getAttribute('content');

      // 2. Check .value for input/select elements
      if (!rawPrice && (priceEl.tagName === 'INPUT' || priceEl.tagName === 'SELECT')) {
        rawPrice = priceEl.value;
      }

      // 3. Fall back to text content
      if (!rawPrice) {
        rawPrice = priceEl.textContent || '';
      }

      // Match price formats: $123.45, 123.45, $1,234.56, etc.
      const priceMatch = rawPrice.match(/\$?([\d,]+\.?\d*)/);
      if (priceMatch) {
        currentPrice = parseFloat(priceMatch[1].replace(/,/g, ''));
      }

      if (CONFIG.DEBUG) {
        console.log(`[Gov-Flip] Price element details:`, {
          tag: priceEl.tagName,
          text: priceEl.textContent?.trim()?.slice(0, 50),
          value: priceEl.value || null,
          dataValue: priceEl.getAttribute('data-value'),
          dataPrice: priceEl.getAttribute('data-price'),
          dataBind: priceEl.getAttribute('data-bind'),
          parsedPrice: currentPrice,
        });
      }
    }

    // Fallback: scan page for text like "Current Bid: $X" if selectors missed
    if (currentPrice === null) {
      const allText = document.body.innerText;
      const bidMatch = allText.match(/(?:Current\s*Bid|High\s*Bid|Bid\s*Amount|Winning\s*Bid|Starting\s*Bid)[:\s]*\$?([\d,]+\.?\d*)/i);
      if (bidMatch) {
        currentPrice = parseFloat(bidMatch[1].replace(/,/g, ''));
        if (CONFIG.DEBUG) {
          console.log(`[Gov-Flip] ✓ Found price via text scan: $${currentPrice}`);
        }
      }
    }

    if (currentPrice === null && CONFIG.DEBUG) {
      console.log('[Gov-Flip] ✗ Could not extract price from any method. Check the elements above in the DEBUG section.');
    }

    // Get description (optional)
    const descEl = querySelector(CONFIG.SELECTORS.description, 'description');
    const description = descEl?.textContent?.trim()?.slice(0, 500) || '';

    if (CONFIG.DEBUG) {
      console.log('[Gov-Flip] Scraped data:', { title, imageUrl, currentPrice, descriptionLength: description.length });
    }

    return { title, imageUrl, currentPrice, description };
  }

  // ============================================
  // UI Components
  // ============================================

  function createScanButton() {
    const button = document.createElement('button');
    button.className = 'gf-scan-btn';
    button.innerHTML = `
      <svg class="gf-scan-btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
      </svg>
      <span>Analyze</span>
    `;
    button.addEventListener('click', handleScanClick);
    return button;
  }

  function createCard(data) {
    const { item_name, estimated_value, ebay_fees, shipping_estimate, profit_margin, confidence, quantity, condition, comparable_sales, current_price } = data;

    // Determine profit sentiment
    const profitSentiment = profit_margin > 0 ? 'positive' : profit_margin < 0 ? 'negative' : 'neutral';

    // Determine confidence level
    const confLevel = confidence >= 0.8 ? 'high' : confidence >= 0.5 ? 'medium' : 'low';
    const confText = confidence >= 0.8 ? 'High' : confidence >= 0.5 ? 'Medium' : 'Low';

    const card = document.createElement('div');
    card.className = 'gf-card';
    card.innerHTML = `
      <div class="gf-card-header">
        <span class="gf-card-title">Gov-Flip</span>
        <button class="gf-card-close" aria-label="Close">&times;</button>
      </div>
      <div class="gf-card-body">
        <h3 class="gf-item-name">${escapeHtml(item_name)}${quantity > 1 ? ` &times; ${quantity}` : ''}</h3>

        <div class="gf-profit-hero ${profitSentiment}">
          <div class="gf-profit-label">Estimated Profit</div>
          <div class="gf-profit-value ${profitSentiment}">${profit_margin >= 0 ? '+' : ''}$${formatNumber(profit_margin)}</div>
        </div>

        <div class="gf-breakdown">
          <div class="gf-row">
            <span class="gf-row-label">eBay Market Value</span>
            <span class="gf-row-value accent">$${formatNumber(estimated_value)}</span>
          </div>
          ${ebay_fees ? `
          <div class="gf-row">
            <span class="gf-row-label">eBay Fees (13%)</span>
            <span class="gf-row-value deduction">-$${formatNumber(ebay_fees)}</span>
          </div>` : ''}
          ${shipping_estimate ? `
          <div class="gf-row">
            <span class="gf-row-label">Est. Shipping</span>
            <span class="gf-row-value deduction">-$${formatNumber(shipping_estimate)}</span>
          </div>` : ''}
          ${current_price ? `
          <div class="gf-row">
            <span class="gf-row-label">Current Bid</span>
            <span class="gf-row-value">$${formatNumber(current_price)}</span>
          </div>` : ''}
          <div class="gf-row">
            <span class="gf-row-label">Condition</span>
            <span class="gf-row-value">${capitalize(condition)}</span>
          </div>
        </div>

        <div class="gf-meta">
          <div class="gf-confidence">
            <span class="gf-confidence-dot gf-confidence-${confLevel}"></span>
            ${confText} confidence
          </div>
          <div>${comparable_sales} comparable sale${comparable_sales !== 1 ? 's' : ''}</div>
        </div>
      </div>
    `;

    // Close button handler
    card.querySelector('.gf-card-close').addEventListener('click', () => {
      card.remove();
      cardElement = null;
    });

    return card;
  }

  function createLoadingCard() {
    const card = document.createElement('div');
    card.className = 'gf-card';
    card.innerHTML = `
      <div class="gf-card-header">
        <span class="gf-card-title">Gov-Flip Analysis</span>
        <button class="gf-card-close" aria-label="Close">&times;</button>
      </div>
      <div class="gf-loading">
        <div class="gf-spinner"></div>
        <div class="gf-loading-text">Analyzing listing...</div>
      </div>
    `;

    card.querySelector('.gf-card-close').addEventListener('click', () => {
      card.remove();
      cardElement = null;
    });

    return card;
  }

  function createErrorCard(message) {
    const card = document.createElement('div');
    card.className = 'gf-card';
    card.innerHTML = `
      <div class="gf-card-header">
        <span class="gf-card-title">Gov-Flip Analysis</span>
        <button class="gf-card-close" aria-label="Close">&times;</button>
      </div>
      <div class="gf-error">
        <div class="gf-error-icon">⚠️</div>
        <div class="gf-error-message">${escapeHtml(message)}</div>
        <button class="gf-retry-btn">Try Again</button>
      </div>
    `;

    card.querySelector('.gf-card-close').addEventListener('click', () => {
      card.remove();
      cardElement = null;
    });

    card.querySelector('.gf-retry-btn').addEventListener('click', () => {
      card.remove();
      cardElement = null;
      handleScanClick();
    });

    return card;
  }

  function createNoDataCard(itemName) {
    const card = document.createElement('div');
    card.className = 'gf-card';
    card.innerHTML = `
      <div class="gf-card-header">
        <span class="gf-card-title">Gov-Flip Analysis</span>
        <button class="gf-card-close" aria-label="Close">&times;</button>
      </div>
      <div class="gf-card-body">
        <h3 class="gf-item-name">${escapeHtml(itemName)}</h3>
        <div class="gf-no-data">
          <p>No comparable eBay sales found for this item.</p>
          <p style="margin-top: 8px; font-size: 12px;">Try searching manually or check back later.</p>
        </div>
      </div>
    `;

    card.querySelector('.gf-card-close').addEventListener('click', () => {
      card.remove();
      cardElement = null;
    });

    return card;
  }

  // ============================================
  // Core Logic
  // ============================================

  async function handleScanClick() {
    if (isAnalyzing) return;

    // Scrape the listing data
    const listingData = scrapeListingData();

    if (!listingData.title) {
      showCard(createErrorCard('Could not find listing title. Are you on a listing page?'));
      return;
    }

    if (!listingData.imageUrl) {
      showCard(createErrorCard('Could not find listing image.'));
      return;
    }

    // Update button state
    isAnalyzing = true;
    updateButtonState(true);

    // Show loading card
    showCard(createLoadingCard());

    try {
      const response = await fetch(CONFIG.WORKER_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: listingData.title,
          description: listingData.description,
          image_url: listingData.imageUrl,
          current_price: listingData.currentPrice,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `Server error: ${response.status}`);
      }

      const data = await response.json();

      // Check if we got valid results
      if (data.comparable_sales === 0 || data.estimated_value === 0) {
        showCard(createNoDataCard(data.item_name || listingData.title));
      } else {
        showCard(createCard(data));
      }

    } catch (error) {
      console.error('Gov-Flip error:', error);
      showCard(createErrorCard(error.message || 'Failed to analyze listing'));
    } finally {
      isAnalyzing = false;
      updateButtonState(false);
    }
  }

  function showCard(card) {
    // Remove existing card
    if (cardElement) {
      cardElement.remove();
    }
    cardElement = card;
    document.body.appendChild(card);
  }

  function updateButtonState(loading) {
    if (!buttonElement) return;

    if (loading) {
      buttonElement.disabled = true;
      buttonElement.querySelector('span').textContent = 'Analyzing...';
    } else {
      buttonElement.disabled = false;
      buttonElement.querySelector('span').textContent = 'Scan for Profit';
    }
  }

  // ============================================
  // Utility Functions
  // ============================================

  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  function formatNumber(num) {
    return num.toLocaleString('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
  }

  function capitalize(str) {
    if (!str) return 'Unknown';
    return str.charAt(0).toUpperCase() + str.slice(1).replace(/_/g, ' ');
  }

  // ============================================
  // Initialization
  // ============================================

  function init() {
    // Only run on listing pages
    if (!isListingPage()) {
      console.log('Gov-Flip: Not a listing page, skipping injection');
      return;
    }

    // Check if already injected
    if (document.querySelector('.gf-scan-btn')) {
      return;
    }

    // Create and inject the scan button
    buttonElement = createScanButton();
    document.body.appendChild(buttonElement);

    console.log('Gov-Flip: Scan button injected');

    // Debug helper: dump page structure hints
    if (CONFIG.DEBUG) {
      console.log('[Gov-Flip] === DEBUG: Page Structure Hints ===');

      // Find all h1 elements
      const h1s = document.querySelectorAll('h1');
      console.log(`[Gov-Flip] Found ${h1s.length} h1 elements:`, [...h1s].map(el => ({
        text: el.textContent?.trim()?.slice(0, 50),
        id: el.id || null,
        class: el.className || null
      })));

      // Find elements with "price", "bid", or "cost" in class/id
      const priceEls = document.querySelectorAll('[class*="price"], [class*="bid"], [class*="Price"], [class*="Bid"], [id*="price"], [id*="bid"], [id*="Price"], [id*="Bid"], [data-bind*="rice"], [data-bind*="id"]');
      console.log(`[Gov-Flip] Found ${priceEls.length} price/bid elements:`, [...priceEls].slice(0, 10).map(el => ({
        tag: el.tagName,
        text: el.textContent?.trim()?.slice(0, 50),
        id: el.id || null,
        class: el.className || null,
        dataBind: el.getAttribute('data-bind') || null,
        value: el.value || null,
        outerHTML: el.outerHTML?.slice(0, 150)
      })));

      // Find main images
      const imgs = document.querySelectorAll('img[src*="photo"], img[src*="image"], img[src*="asset"]');
      console.log(`[Gov-Flip] Found ${imgs.length} likely product images:`, [...imgs].slice(0, 3).map(el => ({
        src: el.src?.slice(0, 80),
        id: el.id || null,
        class: el.className || null,
        parent: el.parentElement?.tagName
      })));

      console.log('[Gov-Flip] === END DEBUG ===');
      console.log('[Gov-Flip] Tip: Use these hints to update SELECTORS in content.js');
    }
  }

  // Wait for DOM to be ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // Also handle SPA-style navigation (if GovDeals uses it)
  let lastUrl = location.href;
  new MutationObserver(() => {
    const url = location.href;
    if (url !== lastUrl) {
      lastUrl = url;
      // Re-initialize on URL change
      setTimeout(init, 500);
    }
  }).observe(document, { subtree: true, childList: true });

})();
