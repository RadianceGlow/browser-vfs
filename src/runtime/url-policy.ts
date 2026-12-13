const PROMOTION_PROTOCOLS = new Set(["http:", "https:", "chrome:", "file:"]);

function parseCanonical(value: string | undefined): string | null {
  if (!value) return null;
  try { return new URL(value).href; } catch { return null; }
}

export function promotionRestoreUrl(value: string | undefined): string | null {
  const canonical = parseCanonical(value);
  if (!canonical) return null;
  const protocol = new URL(canonical).protocol;
  return PROMOTION_PROTOCOLS.has(protocol) ? canonical : null;
}

export function initialRestoreUrl(tab: chrome.tabs.Tab): string {
  for (const candidate of [tab.pendingUrl, tab.url]) {
    const promoted = promotionRestoreUrl(candidate);
    if (promoted) return promoted;
  }
  return "about:blank";
}
