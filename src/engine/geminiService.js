/**
 * Optional Hybrid Gemini Voice Engine (browser localStorage key only).
 * Sends spoken Tamil/Tanglish/English transcript + exact deterministic snapshot
 * from inventoryEngine.js to Gemini REST API, then maps structured intent back
 * onto deterministic UI cards and WhatsApp drafts.
 */

import { buildWhatsAppDraft, findSkuRows } from './inventoryEngine.js';

export const GEMINI_STORAGE_KEY = 'frai_gemini_api_key';
const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];

export function getStoredGeminiKey() {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(GEMINI_STORAGE_KEY)?.trim() || '';
  } catch {
    return '';
  }
}

export function saveGeminiKey(key) {
  if (typeof window === 'undefined') return;
  const cleaned = String(key || '').trim();
  if (!cleaned) {
    window.localStorage.removeItem(GEMINI_STORAGE_KEY);
  } else {
    window.localStorage.setItem(GEMINI_STORAGE_KEY, cleaned);
  }
}

export function clearGeminiKey() {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(GEMINI_STORAGE_KEY);
}

export function getEffectiveGeminiKey() {
  const localKey = getStoredGeminiKey();
  if (localKey) return localKey;

  const envKey = import.meta.env?.VITE_GEMINI_API_KEY;
  if (
    envKey &&
    typeof envKey === 'string' &&
    envKey.trim().length > 10 &&
    !envKey.includes('your_optional_gemini_api_key_here')
  ) {
    return envKey.trim();
  }
  return '';
}

function buildDeterministicContext(snapshot) {
  return {
    branches: snapshot.salesSummary.branches,
    salesSummary: {
      totalSalesInr: snapshot.salesSummary.totalSalesInr,
      highestBranch: snapshot.salesSummary.highestBranch,
      lowestBranch: snapshot.salesSummary.lowestBranch,
    },
    stockoutRisks: snapshot.stockoutRisks.map((r) => ({
      branch: r.branch,
      sku: r.sku,
      stock_qty: r.stock_qty,
      avg_daily_sales: r.avg_daily_sales,
      days_of_cover: r.days_of_cover,
    })),
    slowMovingSummary: {
      deadStockLockedInr: snapshot.slowMovingSummary.deadStockLockedInr,
      totalSlowMovingInr: snapshot.slowMovingSummary.totalSlowMovingInr,
      deadStockItems: snapshot.slowMovingSummary.deadStockItems.map((i) => ({
        branch: i.branch,
        sku: i.sku,
        stock_qty: i.stock_qty,
        locked_capital: i.locked_capital,
        days_since_last_sale: i.days_since_last_sale,
      })),
    },
    transferRecommendations: snapshot.transferRecommendations,
    inventory: snapshot.enrichedRows.map((r) => ({
      branch: r.branch,
      sku: r.sku,
      stock_qty: r.stock_qty,
      avg_daily_sales: r.avg_daily_sales,
      days_of_cover: r.days_of_cover,
      selling_price: r.selling_price,
    })),
  };
}

function mapGeminiResultToUi(parsed, snapshot) {
  const intent = parsed.intent || 'STORE_OVERVIEW';

  if (intent === 'NOISE_RETRY') {
    return {
      intent: 'NOISE_RETRY',
      spokenText:
        parsed.spokenText ||
        'Konjam noise jasthi-aa irukku, thirumba clear-aa sollunga',
      statusNote: 'Unclear audio detected — mic stays ready.',
      cards: [],
      quickReplies: [],
      whatsappDraft: null,
      keepMicReady: true,
    };
  }

  if (intent === 'AMBIGUOUS_SKU' && Array.isArray(parsed.ambiguousOptions) && parsed.ambiguousOptions.length >= 2) {
    const opts = parsed.ambiguousOptions.slice(0, 2);
    return {
      intent: 'AMBIGUOUS_SKU',
      spokenText: parsed.spokenText || `${opts[0]}-aa illa ${opts[1]}-aa?`,
      statusNote: 'Gemini Hybrid — tap a model below to confirm.',
      cards: [],
      quickReplies: opts.map((opt) => ({
        label: opt,
        query: parsed.branch
          ? `${parsed.branch} branch-la ${opt} stock evlo irukku?`
          : `${opt} stock sollu`,
      })),
      whatsappDraft: null,
      keepMicReady: true,
    };
  }

  const cards = [];
  let whatsappDraft = null;

  const matchedTransfer =
    (parsed.sku &&
      snapshot.transferRecommendations.find(
        (t) => t.sku.toLowerCase() === String(parsed.sku).toLowerCase()
      )) ||
    (parsed.branch &&
      snapshot.transferRecommendations.find(
        (t) =>
          t.toBranch.toLowerCase() === String(parsed.branch).toLowerCase() ||
          t.fromBranch.toLowerCase() === String(parsed.branch).toLowerCase()
      )) ||
    snapshot.transferRecommendations[0] ||
    null;

  if (parsed.openWhatsAppGate || intent === 'TRANSFER_CONFIRM') {
    if (matchedTransfer) {
      whatsappDraft = buildWhatsAppDraft(matchedTransfer);
      cards.push({
        type: 'transfer',
        color: 'green',
        title: 'Recommended Transfer',
        data: matchedTransfer,
      });
    }
    return {
      intent: 'TRANSFER_CONFIRM',
      spokenText:
        parsed.spokenText ||
        (matchedTransfer
          ? `Confirm panren: ${matchedTransfer.units} units ${matchedTransfer.sku}, ${matchedTransfer.fromBranch}-la irundhu ${matchedTransfer.toBranch}-ku WhatsApp draft ready.`
          : 'Urgent transfer thevai illa.'),
      statusNote: 'Gemini Hybrid • Safety Confirmation Gate active.',
      cards,
      quickReplies: [],
      whatsappDraft,
      keepMicReady: false,
    };
  }

  if (parsed.showStockCard) {
    const matchedRows = parsed.sku
      ? findSkuRows(snapshot.enrichedRows, parsed.sku, parsed.branch || null)
      : parsed.branch
        ? snapshot.enrichedRows.filter(
            (r) =>
              r.branch.toLowerCase() === String(parsed.branch).toLowerCase() &&
              r.is_stockout_risk
          )
        : snapshot.stockoutRisks;

    const focusRow =
      matchedRows.find((r) => r.is_stockout_risk) ||
      matchedRows[0] ||
      snapshot.stockoutRisks[0];

    if (focusRow) {
      cards.push({
        type: 'stock',
        color: focusRow.is_stockout_risk ? 'red' : 'blue',
        title: focusRow.is_stockout_risk ? 'Stockout Risk' : `${focusRow.sku} Stock`,
        data: {
          primary: focusRow,
          allBranches: findSkuRows(snapshot.enrichedRows, focusRow.sku, null),
        },
      });
    }
  }

  if (parsed.showSlowMovingCard && cards.length < 3) {
    cards.push({
      type: 'slow_moving',
      color: 'amber',
      title: 'Slow-Moving / Locked Cash',
      data: snapshot.slowMovingSummary,
    });
  }

  if (parsed.showSalesCard && cards.length < 3) {
    cards.push({
      type: 'sales',
      color: 'blue',
      title: "Today's Sales Summary",
      data: snapshot.salesSummary,
    });
  }

  if (parsed.showTransferCard && matchedTransfer && cards.length < 3) {
    cards.push({
      type: 'transfer',
      color: 'green',
      title: 'Recommended Transfer',
      data: matchedTransfer,
    });
  }

  // Ensure broad greetings or overviews always show useful glanceable cards
  if (cards.length === 0 && (intent === 'GREETING' || intent === 'STORE_OVERVIEW')) {
    if (snapshot.stockoutRisks[0]) {
      const risk = snapshot.stockoutRisks[0];
      cards.push({
        type: 'stock',
        color: 'red',
        title: 'Stockout Risk',
        data: {
          primary: risk,
          allBranches: findSkuRows(snapshot.enrichedRows, risk.sku, null),
        },
      });
    }
    cards.push({
      type: 'sales',
      color: 'blue',
      title: "Today's Sales Summary",
      data: snapshot.salesSummary,
    });
    if (matchedTransfer) {
      cards.push({
        type: 'transfer',
        color: 'green',
        title: 'Recommended Transfer',
        data: matchedTransfer,
      });
    }
  }

  return {
    intent,
    spokenText: parsed.spokenText || '3 branch data ready-aa irukku.',
    statusNote: 'Hybrid Gemini Voice Engine • Deterministic numbers verified.',
    cards: cards.slice(0, 3),
    quickReplies: [],
    whatsappDraft: null,
    keepMicReady: false,
  };
}

/**
 * Calls Gemini REST API (gemini-3.5-flash-lite with gemini-3.8-flash fallback).
 * Returns UI response object, or `{ fallbackNeeded: true }` if unreachable.
 */
export async function queryGeminiHybrid(transcript, snapshot, apiKey) {
  const storeContext = buildDeterministicContext(snapshot);

  const systemPrompt = [
    'You are FRAI (Friend AI), a warm, trusted retail shop manager assistant in Chennai.',
    'The owner may speak in Tamil, Tanglish, or English (including slight voice-to-text mishearings like electrician->Velachery, tambourine->Tambaram, teenager->T. Nagar).',
    'Reply in warm, natural, concise Tanglish (STRICTLY under 25 words) using ONLY the exact numbers in STORE_DATA. Never invent or guess numbers.',
    'Return ONLY valid JSON with these fields:',
    '{',
    '  "intent": "GREETING" | "STORE_OVERVIEW" | "STOCK_INSIGHT" | "SALES_SUMMARY" | "TRANSFER_CONFIRM" | "AMBIGUOUS_SKU" | "NOISE_RETRY",',
    '  "spokenText": "warm natural Tanglish reply under 25 words",',
    '  "sku": "exact SKU from STORE_DATA or null",',
    '  "branch": "Tambaram" | "Velachery" | "T. Nagar" | null,',
    '  "showStockCard": boolean,',
    '  "showSlowMovingCard": boolean,',
    '  "showTransferCard": boolean,',
    '  "showSalesCard": boolean,',
    '  "openWhatsAppGate": boolean,',
    '  "ambiguousOptions": ["SKU 1", "SKU 2"]',
    '}',
    'Rules:',
    '- If user says "Samsung A series" without picking A55/A35, set intent="AMBIGUOUS_SKU", ambiguousOptions=["Samsung A55","Samsung A35"], spokenText="Samsung A55-aa illa A35-aa?".',
    '- If user asks to send/approve transfer message ("transfer message anuppu", "whatsapp anuppu"), set intent="TRANSFER_CONFIRM" and openWhatsAppGate=true.',
    '- If user greets ("hi", "hello", "vanakkam") or asks broad status ("summary", "moonu branch", "all branches"), set intent="STORE_OVERVIEW" with showStockCard=true, showSalesCard=true, showTransferCard=true.',
    '- If user asks about sales, set showSalesCard=true.',
    '- If user asks about stock or slow-moving cash, enable the matching cards (max 3 total).',
    `STORE_DATA: ${JSON.stringify(storeContext)}`,
  ].join('\n');

  for (const model of GEMINI_MODELS) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
        apiKey
      )}`;

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `${systemPrompt}\n\nOwner spoke: "${transcript}"`,
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.25,
            responseMimeType: 'application/json',
          },
        }),
      });

      if (!res.ok) {
        continue;
      }

      const data = await res.json();
      const rawText =
        data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      if (!rawText) continue;

      const cleanedJson = rawText
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```$/i, '')
        .trim();

      const parsed = JSON.parse(cleanedJson);
      return {
        ...mapGeminiResultToUi(parsed, snapshot),
        modelUsed: model,
        fallbackNeeded: false,
      };
    } catch {
      // Try next fallback model or fall back cleanly to local engine
    }
  }

  return { fallbackNeeded: true };
}
