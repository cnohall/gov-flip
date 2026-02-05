// ============================================
// Gov-Flip Background Service Worker
// ============================================

// Handle extension icon click (optional - opens GovDeals if not there)
chrome.action.onClicked.addListener(async (tab) => {
  if (tab.url?.includes('govdeals.com')) {
    // Already on GovDeals - inject content script if not already
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content.js']
      });
    } catch (e) {
      console.log('Content script already injected or page not ready');
    }
  } else {
    // Open GovDeals
    chrome.tabs.create({ url: 'https://www.govdeals.com' });
  }
});

// Listen for messages from content script (for future features)
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'GET_CONFIG') {
    // Could fetch config from storage in the future
    sendResponse({ success: true });
  }
  return true; // Keep channel open for async response
});

console.log('Gov-Flip background service worker loaded');
