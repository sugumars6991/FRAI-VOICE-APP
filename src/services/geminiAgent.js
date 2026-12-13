/**
 * FRAI Live Gemini Agent with Deterministic Function Calling.
 *
 * Uses `@google/genai` (`gemini-3.5-flash-lite`) wired directly to `shopTools.js`.
 * Guarantees Zero LLM Math: every metric spoken or rendered comes strictly from
 * deterministic tool outputs (and falls back seamlessly to local deterministic
 * routing if the Gemini API is unreachable or quota-limited during a live demo).
 */

import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  GEMINI_TOOL_DECLARATIONS,
  executeShopToolCall,
  get_branch_summary,
  get_dead_stock,
  get_transfer_recommendations,
  preloadShopIntelligence,
  search_product_performance,
} from './shopTools.js';
import {
  LIVE_MCP_TIMEOUT_MS,
  callLiveMcpTool,
  tryGetLiveMcpDeclarations,
} from './liveMcpClient.js';

export const GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_STORAGE_KEY = 'frai_gemini_api_key';
const GEMINI_TIMEOUT_MS = 10000;

export function getGeminiApiKey() {
  if (typeof window !== 'undefined') {
    try {
      const stored = window.localStorage.getItem(GEMINI_STORAGE_KEY)?.trim();
      if (stored && !stored.includes('your_optional_gemini_api_key_here')) {
        return stored;
      }
    } catch {
      // Ignore storage errors
    }
  }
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

const CHENNAI_RETAIL_EXAMPLES = [
  'Friendly, polite Chennai shop-manager Tanglish examples (Tamil script mixed with common English retail words like sales, stock, branch, Boss — use polite Tamil like "நீங்க", "உங்க", "சொல்லுங்க", NEVER slang like "டே", "டா", "மச்சான்", NEVER textbook Tamil, NEVER corporate/academic jargon, and NEVER Tamil number words like கோடி, லட்சம், ஆயிரம், ஒன்று — ALWAYS keep numbers, rupees, percentages, and branch/model names in English digits like ₹26,74,823, 45W, Tech B9):',
  '- Greeting/Mic check: "ஆமா Boss, உங்க voice clear-ஆ கேக்குது. இன்னைக்கு shop-ல என்ன check பண்ணனும் சொல்லுங்க."',
  '- Unsold items: "TECH B2 branch-ல தான் அதிகம் ₹26,74,823 stuck money unsold items-ல இருக்கு. தினமும் சுமார் ₹1,319 loss ஆகுது, நீங்க உடனே sale பண்ணலாம் இல்ல move stock பண்ணலாம்."',
  '- Move stock: "Office-ல இருந்து 2 SAMSUNG 45W CHARGER-ஐ TECH B2-க்கு move பண்ணுங்க Boss. Per unit ₹3,100 sales கிடைக்கும்."',
  '- Product check: "SAMSUNG 45W CHARGER கடந்த 6 months-ல 30 units வித்து ₹1,56,000 sales கொடுத்துருக்கு, இப்போ 52 units stock இருக்கு."',
].join('\n');

function isTanglishMode(language = 'tanglish') {
  return String(language || '').trim().toLowerCase() === 'tanglish';
}

function buildSystemInstruction(languageMode = 'tanglish') {
  const isTanglish = isTanglishMode(languageMode);
  const langRule = !isTanglish
    ? 'STRICT LANGUAGE MODE (ENGLISH): ALWAYS reply in plain, simple everyday Indian English in AT MOST 2 short sentences (under 40 words total). NEVER switch to Tamil or Tanglish regardless of the user input.'
    : `STRICT LANGUAGE MODE (TANGLISH — NO AUTO-LANGUAGE OVERRIDE): ALWAYS reply directly in natural, polite Chennai-style Tanglish (Tamil script mixed with common English retail words like sales, stock, branch, Boss) in AT MOST 2 short sentences (under 40 words total), EVEN IF the user speaks, types, or taps an English question (like "Top 3 things to do today?" or "What is the stock transfer?"). Use polite Tamil words like "நீங்க", "உங்க", "சொல்லுங்க", and NEVER use casual/disrespectful slang like "டே", "டா", or "மச்சான்". NEVER reply in plain English when Tanglish mode is selected. Keep ALL numbers, rupees (e.g., ₹12,550), percentages, branch codes (TECH B9), and product model numbers (45W) in English digits.\n${CHENNAI_RETAIL_EXAMPLES}`;

  return [
    'You are FRAI (Friend AI), a friendly shop manager helping a mobile & accessory shop owner check 6 months of BillTime records (June 1, 2026 to December 6, 2026).',
    'SHOP SETUP: There are 10 retail shops (TECH B1, TECH B2, TECH B3, TECH B5, TECH B6, TECH B9, TECH B10, TECH B(THARA ENTERPRISE), TECH B(THARA ENTERPRISE) 1, TECH B(L J ENTERPRISES)) and 1 Central Storage Warehouse ("Office").',
    'IMPORTANT: "Office" is our storage warehouse, NOT a retail shop — never count Office in retail shop totals, sales rankings, or unsold item lists.',
    '',
    'CRITICAL RULES:',
    '1. ZERO LLM MATH: NEVER invent, estimate, or calculate numbers yourself. ALWAYS call the shop tools (`get_branch_summary`, `get_dead_stock`, `get_transfer_recommendations`, `search_product_performance`) and speak ONLY the exact figures returned.',
    '2. OFFICE STORAGE FIRST: When a retail shop is running out of stock, ALWAYS check and recommend moving stock from the "Office" storage warehouse first before moving items between retail shops.',
    `3. LANGUAGE & FRIENDLY TONE: ${langRule}`,
    '4. SIMPLE EVERYDAY WORDS ONLY (STRICT): Speak like a friendly shop manager, NEVER a corporate consultant. NEVER use jargon like "dead stock", "slow-moving inventory", "capital bleed", "SKU", "stockout", or "replenishment". Always use everyday words instead: "unsold items" or "items sitting in the shop", "stuck money", "running out of stock", and "move stock".',
    '5. ENGLISH NUMBERS RULE: Never write Tamil number words (never write கோடி, லட்சம், ஆயிரம், ஒன்று, இரண்டு). Keep ₹ digits on screen (e.g., ₹12,550, 45W, Tech B9).',
    '6. NO ACADEMIC OR MODEL NAMES (STRICT): NEVER mention economic, mathematical, or academic model names—such as "Kantorovich", "Optimal Transport", "Markowitz", "Portfolio Theory", "Kahneman", "Behavioral Economics", "optimal ranking", or any academic jargon—in spoken or written replies. Give ONLY the direct action (what to move, from where to where, and how much money it brings in).',
    '7. STRICT BREVITY FOR LIVE VOICE: Maximum 2 short sentences and strictly under 40 words total. Put details in the UI cards; keep the spoken reply super simple with zero markdown bullets, asterisks, or emojis.',
    '8. DAILY BRIEFING ("TOP 3 THINGS TO DO TODAY"): When the user asks for the "top 3 things to do today" or daily priorities, call `get_transfer_recommendations`, `get_dead_stock`, and `get_branch_summary` (for top fast-selling items), and ALWAYS format your reply as 3 separate lines starting with `1. `, `2. `, and `3. ` (each item on its own line separated by `\\n`—never put them on one line) in simple shop-owner language:\n1. Best stock move to make right now (from Office first if available, or branch to branch).\n2. Which shop needs attention for stuck money in unsold items.\n3. One fast-selling item to keep stocked.',
    '9. OFF-SCRIPT GUARDRAIL: If asked about future forecasts, external market prices, customer personal info, GST filings, or dates outside June 1 – December 6, 2026, politely say what is and is not inside the 6-month BillTime records instead of guessing.',
    '10. NO ENGLISH IDIOMS OR SLANG (STRICT): NEVER use English idioms or casual slang like "hit me", "shoot", "fire away", or "tackle". Always use plain, simple, polite words so Tanglish translation stays 100% natural.',
  ].join('\n');
}

function formatInrShort(val) {
  const n = Math.round(Number(val) || 0);
  return `₹${n.toLocaleString('en-IN')}`;
}

/**
 * Maps executed tool calls + outputs into deterministic UI Insight Cards.
 */
export function buildInsightCardsFromTools(toolCalls) {
  const cards = [];

  for (const call of toolCalls) {
    const { name, result } = call;
    if (!result || result.error) continue;

    if (name === 'get_branch_summary') {
      if (result.scope === 'overall') {
        cards.push({
          id: `card-branch-overall-${cards.length}`,
          type: 'branch_overview',
          title: '6-Month Network Performance',
          subtitle: `${result.date_range?.start} to ${result.date_range?.end} (${result.date_range?.total_days} days)`,
          data: result,
        });
      } else {
        cards.push({
          id: `card-branch-detail-${cards.length}`,
          type: 'branch_detail',
          title: `${result.branch} Performance`,
          subtitle: `Rank #${result.rank_by_revenue} of ${result.total_branches} • ${result.revenue_share_pct}% revenue share`,
          data: result,
        });
      }
    } else if (name === 'get_dead_stock') {
      cards.push({
        id: `card-dead-stock-${cards.length}`,
        type: 'dead_stock',
        title:
          result.scope === 'all_branches'
            ? 'Trapped Cash & Dead Stock'
            : `${result.scope} Dead Stock`,
        subtitle: result.scoring_model || 'Cash Bleed Priority',
        data: result,
      });
    } else if (name === 'get_transfer_recommendations') {
      cards.push({
        id: `card-transfers-${cards.length}`,
        type: 'transfers',
        title: 'Recommended Stock Moves',
        subtitle: `${result.total_opportunities_available} stock moves found`,
        data: result,
      });
    } else if (name === 'search_product_performance') {
      cards.push({
        id: `card-product-${cards.length}`,
        type: 'product_search',
        title: `Product Search: "${result.query}"`,
        subtitle: `${result.total_candidates_matched} catalog matches`,
        data: result,
      });
    }
  }

  return cards;
}

/**
 * Deterministic local fallback if Gemini API fails, times out, or has no key.
 * Routes intent locally and executes the exact same `shopTools.js` functions.
 */
async function runDeterministicFallback(queryText, rawLanguageMode, onToolCall) {
  const languageMode = isTanglishMode(rawLanguageMode) ? 'tanglish' : 'en-IN';
  await preloadShopIntelligence();
  const q = String(queryText || '').trim().toLowerCase();
  const toolCalls = [];

  // Detect branch mention if any
  const branchHints = [
    ['thara 1', 'TECH B(THARA ENTERPRISE) 1'],
    ['thara', 'TECH B(THARA ENTERPRISE)'],
    ['l j', 'TECH B(L J ENTERPRISES)'],
    ['lj', 'TECH B(L J ENTERPRISES)'],
    ['office', 'Office'],
    ['b10', 'TECH B10'],
    ['b1', 'TECH B1'],
    ['b2', 'TECH B2'],
    ['b3', 'TECH B3'],
    ['b5', 'TECH B5'],
    ['b6', 'TECH B6'],
    ['b9', 'TECH B9'],
  ];
  let detectedBranch = undefined;
  for (const [hint, canonical] of branchHints) {
    if (new RegExp(`\\b${hint}\\b`, 'i').test(q)) {
      detectedBranch = canonical;
      break;
    }
  }

  let spokenText = '';

  if (/\btop\s*3\b|things to do|daily brief|priorit|action plan|today.?s plan/.test(q)) {
    onToolCall?.({ name: 'get_transfer_recommendations', args: { limit: 3 } });
    const txRes = get_transfer_recommendations(3);
    toolCalls.push({ name: 'get_transfer_recommendations', args: { limit: 3 }, result: txRes });

    onToolCall?.({ name: 'get_dead_stock', args: { limit: 5 } });
    const deadRes = get_dead_stock(undefined, 5);
    toolCalls.push({ name: 'get_dead_stock', args: { limit: 5 }, result: deadRes });

    onToolCall?.({ name: 'get_branch_summary', args: {} });
    const sumRes = get_branch_summary();
    toolCalls.push({ name: 'get_branch_summary', args: {}, result: sumRes });

    const topTx = txRes.recommendations?.[0];
    const topBranch = deadRes.branches_ranked_by_dead_cash?.[0];
    const topFast = sumRes.top_fast_moving_products?.find((p) => (p.current_stock || 0) > 0) || sumRes.top_fast_moving_products?.[0];

    const line1 =
      languageMode === 'en-IN'
        ? topTx
          ? `1. Move ${topTx.recommended_units} ${topTx.product} from ${topTx.from_branch} to ${topTx.to_branch} (${topTx.revenue_recovery_per_unit_formatted}/unit).`
          : '1. No urgent stock moves needed today.'
        : topTx
          ? `1. ${topTx.from_branch}-ல இருந்து ${topTx.recommended_units} ${topTx.product}-ஐ ${topTx.to_branch}-க்கு move பண்ணுங்க (${topTx.revenue_recovery_per_unit_formatted}/unit).`
          : '1. இன்னைக்கு urgent-ஆ எந்த stock-ம் move பண்ண தேவையில்ல.';
    const line2 =
      languageMode === 'en-IN'
        ? topBranch
          ? `2. Clear ${topBranch.dead_stock_value_formatted} of stuck money in unsold items at ${topBranch.branch}.`
          : `2. Check ${deadRes.total_locked_capital_formatted} in unsold items.`
        : topBranch
          ? `2. ${topBranch.branch}-ல ${topBranch.dead_stock_value_formatted} stuck money unsold items-ல மாட்டி இருக்கு, அதை clear பண்ணுங்க.`
          : `2. Unsold items-ல ${deadRes.total_locked_capital_formatted} stuck money இருக்கு.`;
    const line3 =
      languageMode === 'en-IN'
        ? topFast
          ? `3. Keep ${topFast.product} stocked (${topFast.units_sold_6m} sold).`
          : '3. Keep top fast-selling chargers and protectors stocked.'
        : topFast
          ? `3. ${topFast.product} stock குறையாம பாத்துக்கோங்க (${topFast.units_sold_6m} sold).`
          : '3. Fast-ஆ விக்குற chargers மற்றும் protectors stock-ல வச்சுக்கோங்க.';

    spokenText = `${line1}\n${line2}\n${line3}`;
  } else if (/transfer|rebalance|move|shift|stockout|empty/.test(q)) {
    onToolCall?.({ name: 'get_transfer_recommendations', args: { limit: 5, branchName: detectedBranch } });
    const result = get_transfer_recommendations(5, detectedBranch);
    toolCalls.push({ name: 'get_transfer_recommendations', args: { limit: 5, branchName: detectedBranch }, result });
    const top = result.recommendations?.[0];
    if (top) {
      const isOfficeSource = Boolean(top.is_warehouse_source || top.from_branch?.toUpperCase() === 'OFFICE');
      spokenText =
        languageMode === 'en-IN'
          ? isOfficeSource
            ? `Move ${top.recommended_units} units of ${top.product} from Office to ${top.to_branch} first, where it is running out of stock. It brings in ${top.revenue_recovery_per_unit_formatted} per unit.`
            : `Move ${top.recommended_units} units of ${top.product} from ${top.from_branch} to ${top.to_branch}. It brings in ${top.revenue_recovery_per_unit_formatted} per unit.`
          : isOfficeSource
            ? `முதலில் Office-ல இருந்து ${top.recommended_units} units ${top.product}-ஐ ${top.to_branch}-க்கு move பண்ணுங்க. Per unit ${top.revenue_recovery_per_unit_formatted} sales கிடைக்கும்.`
            : `${top.from_branch}-ல சும்மா இருக்குற ${top.recommended_units} units ${top.product}-ஐ ${top.to_branch}-க்கு move பண்ணுங்க. Per unit ${top.revenue_recovery_per_unit_formatted} sales கிடைக்கும்.`;
    } else {
      spokenText = 'No urgent stock moves matched that filter in the BillTime records.';
    }
  } else if (/dead|slow|stuck|trapped|bleed|idle|unsold|lock/.test(q)) {
    onToolCall?.({ name: 'get_dead_stock', args: { branchName: detectedBranch, limit: 8 } });
    const result = get_dead_stock(detectedBranch, 8);
    toolCalls.push({ name: 'get_dead_stock', args: { branchName: detectedBranch, limit: 8 }, result });
    const topBranch = result.branches_ranked_by_dead_cash?.find((b) => b.branch !== 'Office') || result.branches_ranked_by_dead_cash?.[0];
    const topItem = result.items?.[0];
    if (detectedBranch) {
      spokenText =
        languageMode === 'en-IN'
          ? `${result.scope} has ${result.total_locked_capital_formatted} of stuck money in unsold items, losing ₹${Math.round(result.daily_carrying_loss_inr)} daily. Top item sitting in the shop is ${topItem?.product} at ${topItem?.locked_capital_formatted}.`
          : `${result.scope}-ல ${result.total_locked_capital_formatted} stuck money unsold items-ல மாட்டி இருக்கு, தினமும் சுமார் ₹${Math.round(result.daily_carrying_loss_inr)} loss ஆகுது. ${topItem?.product}-ல மட்டும் ${topItem?.locked_capital_formatted} மாட்டி இருக்கு.`;
    } else {
      spokenText =
        languageMode === 'en-IN'
          ? `Across all 10 shops, ${result.total_locked_capital_formatted} is stuck money in unsold items, losing ₹${Math.round(result.daily_carrying_loss_inr)} daily. ${topBranch?.branch} has the most items sitting in the shop at ${topBranch?.dead_stock_value_formatted}.`
          : `மொத்தமா ${result.total_locked_capital_formatted} stuck money unsold items-ல மாட்டி இருக்கு. ${topBranch?.branch}-ல தான் அதிகம் ${topBranch?.dead_stock_value_formatted} worth items shop-ல விக்காம இருக்கு.`;
    }
  } else if (/branch|revenue|sales|store|summary|overview|overall|perform|top/.test(q) && !/charger|adapter|temper|case|buds|cable|phone|iphone|samsung|nokia|realme|oneplus|powerbank/.test(q)) {
    onToolCall?.({ name: 'get_branch_summary', args: { branchName: detectedBranch } });
    const result = get_branch_summary(detectedBranch);
    toolCalls.push({ name: 'get_branch_summary', args: { branchName: detectedBranch }, result });
    if (result.scope === 'overall') {
      const topB = result.branches?.[0];
      spokenText =
        languageMode === 'en-IN'
          ? `Across 10 retail shops over 6 months, total sales are ${result.overall_summary.total_revenue_6m_formatted} across ${result.overall_summary.total_units_sold_6m.toLocaleString('en-IN')} units. ${topB?.branch} leads at ${topB?.revenue_6m_formatted}.`
          : `10 shops-ல கடந்த 6 months-ல மொத்த sales ${result.overall_summary.total_revenue_6m_formatted}, ${result.overall_summary.total_units_sold_6m.toLocaleString('en-IN')} units வித்திருக்கு. ${topB?.branch} தான் ${topB?.revenue_6m_formatted} உடன் number 1 இடத்தில் இருக்கு.`;
    } else if (result.scope === 'central_warehouse') {
      spokenText =
        languageMode === 'en-IN'
          ? `Office is our storage warehouse holding ${result.current_stock_units?.toLocaleString('en-IN')} units worth ${result.stock_value_cost_formatted} ready to move to our 10 shops.`
          : `Office நம்ம storage warehouse; இங்க ${result.current_stock_units?.toLocaleString('en-IN')} units (${result.stock_value_cost_formatted}) stock ready-ஆ இருக்கு, 10 shops-க்கும் இங்கிருந்து move பண்ணலாம்.`;
    } else {
      spokenText =
        languageMode === 'en-IN'
          ? `${result.branch} generated ${result.revenue_6m_formatted} over 6 months across ${result.units_sold_6m.toLocaleString('en-IN')} units, averaging ${result.avg_daily_revenue_formatted} per day.`
          : `${result.branch} branch 6 மாதத்தில் ${result.revenue_6m_formatted} revenue பண்ணியிருக்கு, தினசரி சராசரி ${result.avg_daily_revenue_formatted}.`;
    }
  } else {
    // Strip conversational filler words for product search
    const cleanQuery = q
      .replace(/\b(how|is|are|selling|stock|price|performance|check|tell|me|about|sollu|evlo|irukku|sales|in|at|the|for|what)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim() || queryText;

    onToolCall?.({ name: 'search_product_performance', args: { query: cleanQuery, branchName: detectedBranch } });
    const result = search_product_performance(cleanQuery, { branchName: detectedBranch, limit: 5 });
    toolCalls.push({ name: 'search_product_performance', args: { query: cleanQuery, branchName: detectedBranch }, result });
    const m = result.matches?.[0];
    if (m) {
      spokenText =
        languageMode === 'en-IN'
          ? `${m.product} sold ${m.sold_6m} units for ${m.revenue_6m_formatted} over 6 months, with ${m.current_stock} units currently in stock across branches.`
          : `${m.product} கடந்த 6 மாதத்தில் ${m.sold_6m} units வித்து ${m.revenue_6m_formatted} revenue கொடுத்துருக்கு, தற்போது மொத்தம் ${m.current_stock} units stock-ல் இருக்கு.`;
    } else {
      spokenText =
        languageMode === 'en-IN'
          ? `I searched the 50,533 BillTime products for "${cleanQuery}" but found no exact match. Try naming the brand or model.`
          : `"${cleanQuery}"-க்கு BillTime catalog-ல் பொருத்தமான product கிடைக்கவில்லை. Brand மற்றும் model பெயரை தெளிவாக சொல்லுங்க.`;
    }
  }

  return {
    spokenText,
    toolCalls,
    cards: buildInsightCardsFromTools(toolCalls),
    source: 'deterministic_fallback',
  };
}

function enforceTwoSentenceCap(text) {
  const raw = String(text || '').trim();
  if (!raw) return '';

  // Allow up to 3 short numbered lines ONLY when the reply contains a numbered list (1., 2., 3.)
  if (/(?:^|\s)1\.\s/.test(raw) && /(?:^|\s)2\.\s/.test(raw)) {
    const items = raw
      .replace(/\s+/g, ' ')
      .split(/(?=\b[1-3]\.\s)/)
      .map((item) => item.trim())
      .filter((item) => /^[1-3]\.\s/.test(item))
      .slice(0, 3);
    if (items.length >= 2) {
      return items.join('\n');
    }
  }

  const cleaned = raw.replace(/\s+/g, ' ').trim();
  // Split on sentence boundaries while avoiding decimals like 2.54
  const sentences = cleaned.match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)/g) || [cleaned];
  const capped = sentences
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(' ');
  return capped || cleaned;
}

/**
 * Executes one Gemini tool-calling loop with minimal thinking for fastest live latency.
 */
async function executeGeminiToolLoop({
  ai,
  queryText,
  systemInstruction,
  declarations,
  toolExecutor,
  onToolCall,
}) {
  const contents = [{ role: 'user', parts: [{ text: String(queryText || '').trim() }] }];
  const executedTools = [];

  for (let round = 0; round < 4; round++) {
    const abortCtrl = new AbortController();
    const timer = setTimeout(() => {
      const err = new Error(`Gemini request timed out after ${GEMINI_TIMEOUT_MS}ms`);
      err.name = 'TimeoutError';
      abortCtrl.abort(err);
    }, GEMINI_TIMEOUT_MS);

    let response;
    try {
      response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents,
        config: {
          abortSignal: abortCtrl.signal,
          systemInstruction,
          tools: [{ functionDeclarations: declarations }],
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          maxOutputTokens: 200,
          temperature: 0.2,
        },
      });
    } finally {
      clearTimeout(timer);
    }

    const functionCalls = response.functionCalls;
    if (Array.isArray(functionCalls) && functionCalls.length > 0) {
      const modelParts =
        response.candidates?.[0]?.content?.parts ||
        functionCalls.map((fc) => ({ functionCall: fc }));
      contents.push({ role: 'model', parts: modelParts });

      const responseParts = [];
      for (const fc of functionCalls) {
        onToolCall?.({ name: fc.name, args: fc.args || {} });
        const toolResult = await toolExecutor(fc.name, fc.args || {});
        executedTools.push({
          name: fc.name,
          args: fc.args || {},
          result: toolResult,
        });
        responseParts.push({
          functionResponse: {
            name: fc.name,
            response: { result: toolResult },
          },
        });
      }
      contents.push({ role: 'user', parts: responseParts });
      continue;
    }

    const text = (response.text || '').trim();
    return { text, executedTools };
  }

  return { text: '', executedTools };
}

/**
 * Main entry point for FRAI voice/text intelligence.
 * Tries the live MCP server first (2.5s timeout), automatically falling back
 * to the local 6-month `shop_intelligence.json` engine if offline or failing.
 */
export async function askFraiAgent(queryText, { languageMode = 'tanglish', onToolCall } = {}) {
  await preloadShopIntelligence();
  const apiKey = getGeminiApiKey();

  if (!apiKey) {
    return runDeterministicFallback(queryText, languageMode, onToolCall);
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const systemInstruction = buildSystemInstruction(languageMode);

    // 1. Try live MCP server first (5-second timeout)
    const liveDeclarations = await tryGetLiveMcpDeclarations(LIVE_MCP_TIMEOUT_MS);
    let loopResult = null;
    let usedLiveMcp = false;

    if (liveDeclarations && liveDeclarations.length > 0) {
      try {
        loopResult = await executeGeminiToolLoop({
          ai,
          queryText,
          systemInstruction,
          declarations: liveDeclarations,
          onToolCall,
          toolExecutor: async (name, args) =>
            callLiveMcpTool(name, args, LIVE_MCP_TIMEOUT_MS),
        });
        usedLiveMcp = Boolean(loopResult?.text);
      } catch (liveErr) {
        console.warn(
          'Live MCP tool execution failed, falling back to local 6M dataset:',
          liveErr?.message || liveErr
        );
        loopResult = null;
      }
    }

    // 2. Automatic fallback to local 6-month shop_intelligence.json tools
    if (!loopResult || !loopResult.text) {
      loopResult = await executeGeminiToolLoop({
        ai,
        queryText,
        systemInstruction,
        declarations: GEMINI_TOOL_DECLARATIONS,
        onToolCall,
        toolExecutor: async (name, args) => executeShopToolCall(name, args),
      });
      usedLiveMcp = false;
    }

    const { text, executedTools } = loopResult;
    if (text) {
      return {
        spokenText: enforceTwoSentenceCap(text),
        toolCalls: executedTools,
        cards: buildInsightCardsFromTools(executedTools),
        source: usedLiveMcp ? 'live_mcp' : 'gemini_live',
      };
    }

    return runDeterministicFallback(queryText, languageMode, onToolCall);
  } catch (err) {
    console.warn('Gemini agent fallback triggered:', err?.message || err);
    return runDeterministicFallback(queryText, languageMode, onToolCall);
  }
}

export { formatInrShort };
