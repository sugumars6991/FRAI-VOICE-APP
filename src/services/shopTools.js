/**
 * Deterministic Local Shop Intelligence & Phonetic Search Engine for FRAI.
 *
 * Consumes `src/data/shop_intelligence.json` (generated from BillTime ERP Excel files)
 * and provides zero-latency deterministic tool functions shared by:
 *   1. MCP Server (`mcp/shop-mcp-server.js`)
 *   2. Frontend Gemini Voice Agent (direct function calling via `GEMINI_TOOL_DECLARATIONS`)
 */

let cachedIntelligence = null;
let cachedIndex = null;
let loadPromise = null;

const BRAND_AND_RETAIL_ALIASES = new Map([
  ['ip', ['iphone', 'apple']],
  ['iphone', ['ip', 'apple', 'iph']],
  ['iph', ['iphone', 'ip']],
  ['apple', ['iphone', 'ip']],
  ['sam', ['samsung']],
  ['samsung', ['sam']],
  ['op', ['oppo']],
  ['oppo', ['op']],
  ['1+', ['oneplus', '1plus']],
  ['oneplus', ['1+', '1plus', 'one']],
  ['1plus', ['1+', 'oneplus']],
  ['rm', ['realme']],
  ['realme', ['rm']],
  ['mi', ['redmi', 'xiaomi']],
  ['redmi', ['mi', 'xiaomi']],
  ['xiaomi', ['mi', 'redmi']],
  ['por', ['portronics']],
  ['portronics', ['por']],
  ['zeb', ['zebronics']],
  ['zebronics', ['zeb']],
  ['sd', ['sandisk']],
  ['sandisk', ['sd']],
  ['mt', ['muvtech']],
  ['muvtech', ['mt']],
  ['rs', ['riversong']],
  ['riversong', ['rs']],
  ['ln', ['lensun']],
  ['lensun', ['ln']],
  ['om', ['oneminute']],
  ['gad', ['gadpro']],
  ['gadpro', ['gad']],
  ['adap', ['adapter', 'adaptor', 'charger']],
  ['adapter', ['adap', 'adaptor', 'charger']],
  ['adaptor', ['adap', 'adapter', 'charger']],
  ['temp', ['temper', 'tempered', 'glass']],
  ['temper', ['temp', 'tempered', 'glass']],
  ['tempered', ['temp', 'temper', 'glass']],
  ['pb', ['powerbank', 'p/b']],
  ['p/b', ['powerbank', 'pb']],
  ['powerbank', ['pb', 'p/b', 'powernank']],
  ['powernank', ['powerbank', 'pb']],
  ['tws', ['earbuds', 'buds', 'airpods']],
  ['buds', ['tws', 'earbuds']],
  ['earbuds', ['tws', 'buds']],
  ['bt', ['bluetooth', 'neckband']],
  ['neckband', ['bt', 'wireless']],
  ['pd', ['pendrive']],
  ['pendrive', ['pd']],
  ['c', ['typec', 'type-c']],
  ['typec', ['c', 'type-c']],
  ['aux', ['3.5mm', 'connector']],
  ['btry', ['battery']],
  ['battery', ['btry']],
  ['cam', ['camera']],
  ['camera', ['cam']],
  ['ser', ['series']],
  ['series', ['ser']],
  ['og', ['original']],
  ['original', ['og']],
  ['pro', ['pro']],
  ['watt', ['w']],
  ['watts', ['w']],
]);

const VOICE_PHRASE_REPLACEMENTS = [
  [/\bi\s+phone\b/gi, 'iphone'],
  [/\beye\s+phone\b/gi, 'iphone'],
  [/\bai\s+phone\b/gi, 'iphone'],
  [/\bone\s+plus\b/gi, 'oneplus'],
  [/\breal\s+me\b/gi, 'realme'],
  [/\bsan\s+disk\b/gi, 'sandisk'],
  [/\bpower\s+bank\b/gi, 'powerbank'],
  [/\bpower\s+nank\b/gi, 'powerbank'],
  [/\btype\s*c\b/gi, 'typec'],
  [/\b(\d+)\s*(?:watt|watts|w)\b/gi, '$1w'],
  [/\b(\d+)\s*(?:gb|gig)\b/gi, '$1gb'],
  [/\b(\d+)\s*(?:mah)\b/gi, '$1mah'],
  [/\b(\d+)\s*(?:k)\b/gi, '$1k'],
];

/**
 * Lightweight phonetic skeleton encoder tuned for English/Tanglish mobile & accessory terms.
 * Maps phonetically similar spellings (e.g., "samzung" -> "samsung", "tempar" -> "temper")
 * to the same consonant skeleton.
 */
export function phoneticKey(token) {
  let s = String(token || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!s) return '';
  if (/^\d+$/.test(s)) return s;

  // Common Indian-English / Tanglish voice substitutions
  s = s
    .replace(/^ph/, 'f')
    .replace(/ph/g, 'f')
    .replace(/^ey/, 'i')
    .replace(/^ai/, 'i')
    .replace(/ck/g, 'k')
    .replace(/qu/g, 'k')
    .replace(/[cq]/g, 'k')
    .replace(/z/g, 's')
    .replace(/w/g, 'v')
    .replace(/j/g, 'g')
    .replace(/x/g, 'ks')
    .replace(/d+/g, 'd')
    .replace(/t+/g, 't')
    .replace(/(.)\1+/g, '$1');

  // Keep leading char + digits + consonants
  const first = s[0];
  const rest = s.slice(1).replace(/[aeiouyh]/g, '');
  return (first + rest).slice(0, 8);
}

function normalizeQueryText(raw) {
  let s = String(raw || '').trim();
  for (const [pattern, replacement] of VOICE_PHRASE_REPLACEMENTS) {
    s = s.replace(pattern, replacement);
  }
  return s;
}

function tokenize(str) {
  const normalized = normalizeQueryText(str)
    .toLowerCase()
    .replace(/1\+/g, ' oneplus ')
    .replace(/p\/b/g, ' powerbank ')
    .replace(/[|/_.,()[\]{}:;'"!?+-]+/g, ' ');
  return normalized
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

function levenshteinBounded(a, b, maxDist = 2) {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (a === b) return 0;

  let prev = new Array(lb + 1);
  let curr = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;

  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb];
}

function formatInr(value) {
  const num = Math.round(Number(value) || 0);
  return `₹${num.toLocaleString('en-IN')}`;
}

function round2(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

/**
 * Markowitz Inventory Portfolio Score (Return vs. Risk):
 * Evaluates expected daily revenue return against trapped capital & stagnation risk.
 */
export function computeMarkowitzScore({
  lockedCapital = 0,
  revenue6m = 0,
  sold6m = 0,
  recent30dSold = 0,
  daysSinceLastSale = 189,
  totalDays = 189,
}) {
  const dailyRevenueReturn = totalDays > 0 ? revenue6m / totalDays : 0;
  // Working-capital drag at 18% annualized retail cost of capital
  const dailyCarryingLossInr = round2((lockedCapital * 0.18) / 365);
  const stagnationFactor = 1 + Math.min(2.5, (daysSinceLastSale || 0) / 90);
  const velocityDampener = 1 + recent30dSold * 2 + sold6m * 0.25;
  const bleedScore = round2(((lockedCapital / 500) * stagnationFactor) / velocityDampener);
  const riskAdjustedReturn = lockedCapital > 0
    ? round2((dailyRevenueReturn * 30) / (lockedCapital * stagnationFactor))
    : (dailyRevenueReturn > 0 ? 10 : 0);

  let grade = 'Healthy Core';
  if (lockedCapital >= 10000 && recent30dSold === 0) grade = 'Critical Cash Bleed';
  else if (bleedScore >= 8) grade = 'High Capital Drag';
  else if (bleedScore >= 2.5) grade = 'Moderate Drag';
  else if (riskAdjustedReturn >= 0.5) grade = 'Star Compounder';

  return {
    markowitz_bleed_score: bleedScore,
    markowitz_return_risk_ratio: riskAdjustedReturn,
    daily_revenue_return_inr: round2(dailyRevenueReturn),
    daily_carrying_loss_inr: dailyCarryingLossInr,
    markowitz_grade: grade,
  };
}

/**
 * Kantorovich Optimal Transfer Score:
 * Ranks inter-branch reallocations by expected revenue recovery per unit moved.
 */
export function computeKantorovichTransferMetrics(transferItem) {
  const units = Math.max(1, Number(transferItem.recommended_units) || 1);
  const estUnlock = Number(transferItem.estimated_revenue_unlock_inr) || 0;
  const recoveryPerUnit = round2(estUnlock / units);
  const stagnationBonus = (transferItem.from_recent_30d_sold || 0) === 0 ? 1.2 : 1.0;
  const stockoutUrgency = (transferItem.to_stock || 0) === 0 ? 1.25 : 1.0;
  const efficiencyScore = round2(
    recoveryPerUnit * stagnationBonus * stockoutUrgency + (transferItem.to_daily_velocity || 0) * 150
  );

  return {
    revenue_recovery_per_unit_inr: recoveryPerUnit,
    revenue_recovery_per_unit_formatted: formatInr(recoveryPerUnit),
    kantorovich_efficiency_score: efficiencyScore,
  };
}

function buildSearchIndex(intelligence) {
  const catalog = intelligence.product_catalog || [];
  const metrics = intelligence.product_metrics || [];
  const tokenPostings = new Map();
  const phoneticPostings = new Map();
  const productTokens = new Array(catalog.length);
  const productPhonetics = new Array(catalog.length);
  const productNormStrings = new Array(catalog.length);

  for (let i = 0; i < catalog.length; i++) {
    const name = catalog[i];
    const m = metrics[i];
    const brand = m?.[1] || '';
    const sku = m?.[0] || '';
    const combined = `${name} ${brand} ${sku}`.trim();
    const tokens = tokenize(combined);
    const uniqueTokens = [...new Set(tokens)];
    const uniquePhonetics = new Set();

    productNormStrings[i] = uniqueTokens.join(' ');
    productTokens[i] = uniqueTokens;

    for (const tok of uniqueTokens) {
      let list = tokenPostings.get(tok);
      if (!list) {
        list = [];
        tokenPostings.set(tok, list);
      }
      list.push(i);

      const pk = phoneticKey(tok);
      if (pk && pk.length >= 2) {
        uniquePhonetics.add(pk);
        let plist = phoneticPostings.get(pk);
        if (!plist) {
          plist = [];
          phoneticPostings.set(pk, plist);
        }
        plist.push(i);
      }
    }
    productPhonetics[i] = [...uniquePhonetics];
  }

  return {
    tokenPostings,
    phoneticPostings,
    productTokens,
    productPhonetics,
    productNormStrings,
  };
}

/**
 * Injects pre-loaded intelligence data (for browser/test usage).
 */
export function setShopIntelligence(data) {
  cachedIntelligence = data;
  cachedIndex = buildSearchIndex(data);
  return cachedIntelligence;
}

/**
 * Synchronously loads `src/data/shop_intelligence.json` in Node.js environments.
 */
function ensureDataLoadedSync() {
  if (cachedIntelligence) return cachedIntelligence;

  const getBuiltin = typeof process !== 'undefined' && typeof process.getBuiltinModule === 'function'
    ? process.getBuiltinModule.bind(process)
    : null;

  if (getBuiltin) {
    const fs = getBuiltin('fs');
    const jsonUrl = new URL('../data/shop_intelligence.json', import.meta.url);
    const raw = fs.readFileSync(jsonUrl, 'utf8');
    return setShopIntelligence(JSON.parse(raw));
  }

  throw new Error(
    'Shop intelligence data is not loaded yet in browser context. Call `await preloadShopIntelligence()` or `setShopIntelligence(data)` first.'
  );
}

/**
 * Asynchronously loads `src/data/shop_intelligence.json` (works in both Vite browser and Node.js).
 */
export async function preloadShopIntelligence() {
  if (cachedIntelligence) return cachedIntelligence;
  if (typeof process !== 'undefined' && typeof process.getBuiltinModule === 'function') {
    return ensureDataLoadedSync();
  }
  if (!loadPromise) {
    loadPromise = import('../data/shop_intelligence.json').then((mod) => {
      const data = mod.default || mod;
      return setShopIntelligence(data);
    });
  }
  return loadPromise;
}

// Non-blocking eager preload when imported in browser
if (typeof window !== 'undefined') {
  preloadShopIntelligence().catch(() => {
    // Handled if caller explicitly awaits preloadShopIntelligence
  });
}

/**
 * Resolves user/voice branch queries (e.g. "B3", "thara 1", "lj", "office") to exact branch name.
 */
export function resolveBranchName(branchQuery, intelligence = ensureDataLoadedSync()) {
  if (!branchQuery) return null;
  const raw = String(branchQuery).trim();
  if (!raw) return null;
  const q = raw.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (q === 'all' || q === 'overall' || q === 'total' || q === 'all branches') return null;

  const branches = intelligence.branch_index || intelligence.branches.map((b) => b.branch);

  // 1. Exact case-insensitive match
  const exact = branches.find((b) => b.toLowerCase() === raw.toLowerCase());
  if (exact) return exact;

  // 2. Branch code match (e.g., "b3", "branch 3", "tech b3", "b10")
  const bNumMatch = q.match(/^(?:tech\s*)?(?:branch\s*)?b\s*(\d+)$/) || q.match(/^branch\s*(\d+)$/);
  if (bNumMatch) {
    const target = `TECH B${bNumMatch[1]}`;
    const found = branches.find((b) => b.toUpperCase() === target);
    if (found) return found;
  }

  // 3. Named enterprise / office aliases
  if (q.includes('thara') && q.includes('1')) {
    return branches.find((b) => b.toLowerCase().includes('thara') && b.includes('1')) || null;
  }
  if (q.includes('thara')) {
    return branches.find((b) => b.toLowerCase().includes('thara') && !b.includes('1')) || null;
  }
  if (q === 'lj' || q.includes('l j') || q.includes('lj ')) {
    return branches.find((b) => b.toLowerCase().includes('l j')) || null;
  }
  if (q.includes('office') || q.includes('warehouse') || q.includes('head')) {
    return branches.find((b) => b.toLowerCase() === 'office') || null;
  }

  // 4. Token / substring fallback
  const qTokens = q.split(' ').filter(Boolean);
  let best = null;
  let bestScore = 0;
  for (const b of branches) {
    const bNorm = b.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    const bTokens = bNorm.split(' ');
    let score = 0;
    for (const qt of qTokens) {
      if (bTokens.includes(qt)) score += 2;
      else if (bNorm.includes(qt)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = b;
    }
  }
  return bestScore > 0 ? best : null;
}

/**
 * Tool 1: get_branch_summary(branchName?)
 * Returns store-wise and overall 6-month revenue, unit velocity, stock, and dead-stock metrics.
 */
export function get_branch_summary(branchName) {
  const data = ensureDataLoadedSync();
  const { overall_summary, branches, central_warehouse, fast_moving_items, metadata } = data;

  if (!branchName || /^(all|overall|total|all branches)$/i.test(String(branchName).trim())) {
    return {
      scope: 'overall',
      date_range: metadata.date_range,
      overall_summary: {
        ...overall_summary,
        total_revenue_6m_formatted: formatInr(overall_summary.total_revenue_6m),
        avg_daily_revenue_formatted: formatInr(overall_summary.avg_daily_revenue),
        stock_value_cost_formatted: formatInr(overall_summary.total_physical_stock_value_cost),
      },
      retail_branches_count: branches.length,
      branches: branches.map((b, idx) => ({
        rank: idx + 1,
        branch: b.branch,
        is_warehouse: false,
        revenue_6m: b.revenue_6m,
        revenue_6m_formatted: formatInr(b.revenue_6m),
        units_sold_6m: b.units_sold_6m,
        avg_daily_revenue: b.avg_daily_revenue,
        avg_daily_units: b.avg_daily_units,
        recent_30d_revenue: b.recent_30d_revenue,
        recent_30d_units: b.recent_30d_units,
        current_stock_units: b.current_stock_units,
        stock_value_cost: b.stock_value_cost,
        dead_stock_items_count: b.dead_stock_items_count,
        dead_stock_value_cost: b.dead_stock_value_cost,
      })),
      central_warehouse: central_warehouse
        ? {
            name: central_warehouse.name,
            role: central_warehouse.role,
            current_stock_units: central_warehouse.current_stock_units,
            stock_value_cost: central_warehouse.stock_value_cost,
            stock_value_cost_formatted: formatInr(central_warehouse.stock_value_cost),
            unique_skus_in_stock: central_warehouse.unique_skus_in_stock,
            purchases_6m_value_formatted: formatInr(central_warehouse.purchases_6m_value),
            top_available_stock: (central_warehouse.top_available_stock || []).slice(0, 10),
          }
        : null,
      top_fast_moving_products: (fast_moving_items?.by_revenue || []).slice(0, 5),
    };
  }

  const resolved = resolveBranchName(branchName, data);
  if (!resolved) {
    return {
      error: `Branch "${branchName}" not found.`,
      available_branches: data.branch_index,
    };
  }

  if (resolved.toUpperCase() === 'OFFICE' && central_warehouse) {
    return {
      scope: 'central_warehouse',
      date_range: metadata.date_range,
      ...central_warehouse,
      stock_value_cost_formatted: formatInr(central_warehouse.stock_value_cost),
      purchases_6m_value_formatted: formatInr(central_warehouse.purchases_6m_value),
    };
  }

  const idx = branches.findIndex((b) => b.branch === resolved);
  const b = branches[idx];
  const revSharePct = overall_summary.total_revenue_6m > 0
    ? Math.round((b.revenue_6m / overall_summary.total_revenue_6m) * 10000) / 100
    : 0;

  return {
    scope: 'branch',
    date_range: metadata.date_range,
    rank_by_revenue: idx + 1,
    total_branches: branches.length,
    revenue_share_pct: revSharePct,
    ...b,
    revenue_6m_formatted: formatInr(b.revenue_6m),
    avg_daily_revenue_formatted: formatInr(b.avg_daily_revenue),
    stock_value_cost_formatted: formatInr(b.stock_value_cost),
    dead_stock_value_formatted: formatInr(b.dead_stock_value_cost),
  };
}

/**
 * Tool 2: get_dead_stock(branchName?, limit?)
 * Returns stagnant / dead-stock physical inventory with locked capital and zero recent sales.
 */
export function get_dead_stock(branchName, limit = 15) {
  const data = ensureDataLoadedSync();
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 15));
  const items = data.slow_moving_dead_stock?.items || [];

  let resolvedBranch = null;
  if (branchName && !/^(all|overall|total)$/i.test(String(branchName).trim())) {
    resolvedBranch = resolveBranchName(branchName, data);
    if (!resolvedBranch) {
      return {
        error: `Branch "${branchName}" not found.`,
        available_branches: data.branches.map((b) => b.branch),
      };
    }
    if (resolvedBranch.toUpperCase() === 'OFFICE') {
      return {
        scope: 'Office (Central Warehouse)',
        scoring_model: 'Cash Bleed & Velocity Priority',
        total_dead_stock_entries: 0,
        total_locked_capital_cost: 0,
        total_locked_capital_formatted: '₹0',
        daily_carrying_loss_inr: 0,
        note: 'Office is the Central Storage Warehouse (not a retail sales branch) and is excluded from retail dead-stock alerts. Its stock is reserved for replenishing the 10 retail branches.',
        central_warehouse: data.central_warehouse,
        items: [],
      };
    }
  }

  const filtered = resolvedBranch
    ? items.filter((item) => item.branch === resolvedBranch)
    : items;

  const branchSummary = resolvedBranch
    ? data.branches.find((b) => b.branch === resolvedBranch)
    : null;

  const totalBranchDeadCount = branchSummary
    ? branchSummary.dead_stock_items_count
    : data.slow_moving_dead_stock.summary.total_dead_stock_entries;
  const totalBranchDeadValue = branchSummary
    ? branchSummary.dead_stock_value_cost
    : data.slow_moving_dead_stock.summary.total_locked_capital_cost;

  const totalDays = data.metadata?.date_range?.total_days || 189;
  const enriched = filtered.map((item) => {
    const mk = computeMarkowitzScore({
      lockedCapital: item.locked_capital_cost,
      revenue6m: (item.sold_6m || 0) * (item.unit_cost || 0),
      sold6m: item.sold_6m,
      recent30dSold: item.recent_30d_sold,
      daysSinceLastSale: item.days_since_last_sale,
      totalDays,
    });
    return {
      ...item,
      locked_capital_formatted: formatInr(item.locked_capital_cost),
      cash_bleed_score: mk.markowitz_bleed_score,
      risk_grade: mk.markowitz_grade,
      daily_carrying_loss_inr: mk.daily_carrying_loss_inr,
      loss_summary: `${formatInr(item.locked_capital_cost)} cash trapped (${mk.daily_carrying_loss_inr > 0 ? `₹${mk.daily_carrying_loss_inr}/day carrying loss` : 'zero recent sales'})`,
    };
  });

  // Sort by cash-bleed score descending (ties broken by locked capital)
  enriched.sort(
    (a, b) =>
      (b.cash_bleed_score - a.cash_bleed_score) ||
      (b.locked_capital_cost - a.locked_capital_cost)
  );

  const branchesRankedByDeadCash = [...data.branches]
    .sort((a, b) => b.dead_stock_value_cost - a.dead_stock_value_cost)
    .map((b, idx) => ({
      rank: idx + 1,
      branch: b.branch,
      dead_stock_items_count: b.dead_stock_items_count,
      dead_stock_value_cost: b.dead_stock_value_cost,
      dead_stock_value_formatted: formatInr(b.dead_stock_value_cost),
      daily_carrying_loss_inr: round2((b.dead_stock_value_cost * 0.18) / 365),
    }));

  const dailyTotalCarryingLoss = round2((totalBranchDeadValue * 0.18) / 365);

  return {
    scope: resolvedBranch || 'all_branches',
    scoring_model: 'Cash Bleed & Velocity Priority',
    criteria: data.slow_moving_dead_stock.summary.criteria,
    total_dead_stock_entries: totalBranchDeadCount,
    total_locked_capital_cost: totalBranchDeadValue,
    total_locked_capital_formatted: formatInr(totalBranchDeadValue),
    daily_carrying_loss_inr: dailyTotalCarryingLoss,
    cash_loss_summary: `${formatInr(totalBranchDeadValue)} is trapped in unsold stock, costing ~₹${Math.round(dailyTotalCarryingLoss).toLocaleString('en-IN')}/day.`,
    branches_ranked_by_dead_cash: resolvedBranch ? undefined : branchesRankedByDeadCash,
    returned_count: Math.min(safeLimit, enriched.length),
    items: enriched.slice(0, safeLimit),
  };
}

/**
 * Tool 3: get_transfer_recommendations(limit?, branchName?)
 * Ranks stock moves by Office Central Warehouse first, then highest revenue unlocked per unit moved.
 */
export function get_transfer_recommendations(limit = 10, branchName = undefined) {
  const data = ensureDataLoadedSync();
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 10));
  const items = data.transfer_recommendations?.items || [];

  let resolvedBranch = null;
  if (branchName && !/^(all|overall|total)$/i.test(String(branchName).trim())) {
    resolvedBranch = resolveBranchName(branchName, data);
    if (!resolvedBranch) {
      return {
        error: `Branch "${branchName}" not found.`,
        available_branches: data.branch_index,
      };
    }
  }

  const filtered = resolvedBranch
    ? items.filter((t) => t.from_branch === resolvedBranch || t.to_branch === resolvedBranch)
    : items;

  const ranked = filtered
    .map((t) => {
      const k = computeKantorovichTransferMetrics(t);
      return {
        ...t,
        ...k,
        transfer_value_formatted: formatInr(t.transfer_value_inr),
        estimated_revenue_unlock_formatted: formatInr(t.estimated_revenue_unlock_inr),
      };
    })
    .sort(
      (a, b) =>
        (Number(Boolean(b.is_warehouse_source || b.from_branch?.toUpperCase() === 'OFFICE')) -
          Number(Boolean(a.is_warehouse_source || a.from_branch?.toUpperCase() === 'OFFICE'))) ||
        (b.revenue_recovery_per_unit_inr - a.revenue_recovery_per_unit_inr) ||
        (b.kantorovich_efficiency_score - a.kantorovich_efficiency_score)
    );

  const returned = ranked.slice(0, safeLimit).map((t, idx) => {
    const fromOffice = Boolean(t.is_warehouse_source || t.from_branch?.toUpperCase() === 'OFFICE');
    return {
      priority_rank: idx + 1,
      ...t,
      rationale: fromOffice
        ? `Pull ${t.recommended_units} unit(s) of ${t.product} from Central Warehouse (${t.from_branch}, stock: ${t.from_stock}) to ${t.to_branch} (stock: ${t.to_stock}, sold 6m: ${t.to_sold_6m}) — unlocks ${t.revenue_recovery_per_unit_formatted}/unit.`
        : `Move ${t.recommended_units} unit(s) of ${t.product} from ${t.from_branch} (stock: ${t.from_stock}, sold 30d: ${t.from_recent_30d_sold}) to ${t.to_branch} (stock: ${t.to_stock}, sold 6m: ${t.to_sold_6m}) — unlocks ${t.revenue_recovery_per_unit_formatted}/unit.`,
    };
  });

  const totalUnlock = round2(returned.reduce((s, r) => s + (r.estimated_revenue_unlock_inr || 0), 0));

  return {
    scope: resolvedBranch || 'all_branches',
    ranking_model: 'Office Central Warehouse First + Revenue Unlocked per Unit',
    total_opportunities_available: filtered.length,
    returned_count: returned.length,
    total_transfer_value_returned: round2(
      returned.reduce((s, r) => s + r.transfer_value_inr, 0)
    ),
    total_estimated_revenue_unlock_inr: totalUnlock,
    total_estimated_revenue_unlock_formatted: formatInr(totalUnlock),
    recommendations: returned,
  };
}

function hydrateProductResult(idx, score, matchType, data) {
  const name = data.product_catalog[idx];
  const m = data.product_metrics[idx];
  // [sku, brand, category, sold6m, rev6m, recent30dSold, stockQty, stockCost, avgPrice, lastSaleDate, branchCompact]
  const [
    sku,
    brand,
    category,
    sold_6m,
    revenue_6m,
    recent_30d_sold,
    current_stock,
    stock_value_cost,
    avg_selling_price,
    last_sale_date,
    branchCompact,
  ] = m;

  const totalDays = data.metadata?.date_range?.total_days || 189;
  const avg_daily_units = Math.round((sold_6m / totalDays) * 1000) / 1000;
  const days_of_cover = avg_daily_units > 0
    ? Math.round((current_stock / avg_daily_units) * 10) / 10
    : (current_stock > 0 ? 999 : 0);

  const by_branch = Object.entries(branchCompact || {})
    .map(([bIdxStr, vals]) => {
      const bName = data.branch_index[Number(bIdxStr)] || `Branch#${bIdxStr}`;
      return {
        branch: bName,
        is_warehouse: bName.toUpperCase() === 'OFFICE',
        sold_6m: vals[0],
        revenue_6m: vals[1],
        recent_30d_sold: vals[2],
        current_stock: vals[3],
        stock_value_cost: vals[4],
      };
    })
    .sort((a, b) => (b.revenue_6m - a.revenue_6m) || (b.current_stock - a.current_stock));

  const officeBranchEntry = by_branch.find((b) => b.is_warehouse);

  const lastSaleDaysAgo = last_sale_date && data.metadata?.date_range?.end
    ? Math.max(0, Math.round((Date.parse(`${data.metadata.date_range.end}T00:00:00Z`) - Date.parse(`${last_sale_date}T00:00:00Z`)) / 86400000))
    : totalDays;
  const markowitz = computeMarkowitzScore({
    lockedCapital: stock_value_cost,
    revenue6m: revenue_6m,
    sold6m: sold_6m,
    recent30dSold: recent_30d_sold,
    daysSinceLastSale: lastSaleDaysAgo,
    totalDays,
  });

  return {
    product: name,
    sku,
    brand,
    category,
    match_score: Math.round(score * 100) / 100,
    match_type: matchType,
    sold_6m,
    revenue_6m,
    revenue_6m_formatted: formatInr(revenue_6m),
    recent_30d_sold,
    avg_daily_units,
    current_stock,
    office_warehouse_stock: officeBranchEntry?.current_stock || 0,
    stock_value_cost,
    stock_value_formatted: formatInr(stock_value_cost),
    days_of_cover,
    avg_selling_price,
    last_sale_date: last_sale_date || null,
    stock_health: {
      bleed_score: markowitz.markowitz_bleed_score,
      grade: markowitz.markowitz_grade,
      daily_carrying_loss_inr: markowitz.daily_carrying_loss_inr,
    },
    by_branch,
  };
}

/**
 * Tool 4: search_product_performance(query, options?)
 * Performs deterministic + alias-expanded + phonetic + fuzzy search against `product_catalog`
 * so mispronounced or abbreviated mobile/accessory models still match accurately.
 */
export function search_product_performance(query, options = {}) {
  const data = ensureDataLoadedSync();
  const idxData = cachedIndex || (cachedIndex = buildSearchIndex(data));
  const rawQuery = String(query || '').trim();
  const limit = Math.min(25, Math.max(1, Number(options?.limit) || 8));

  if (!rawQuery) {
    return {
      query: rawQuery,
      matches: [],
      error: 'Please provide a product or model search query.',
    };
  }

  let branchFilter = null;
  if (options?.branchName) {
    branchFilter = resolveBranchName(options.branchName, data);
  }

  const queryTokens = tokenize(rawQuery);
  if (queryTokens.length === 0) {
    return { query: rawQuery, matches: [] };
  }

  // Build expanded token set & phonetic set for candidate retrieval
  const candidateScores = new Map(); // idx -> base retrieval hit flag
  const expandedTokensPerQueryToken = queryTokens.map((qt) => {
    const aliases = BRAND_AND_RETAIL_ALIASES.get(qt) || [];
    const pk = phoneticKey(qt);
    return { qt, aliases, pk };
  });

  const addCandidate = (idx) => {
    if (!candidateScores.has(idx)) candidateScores.set(idx, 0);
  };

  for (const { qt, aliases, pk } of expandedTokensPerQueryToken) {
    const exactList = idxData.tokenPostings.get(qt);
    if (exactList) {
      for (const idx of exactList) addCandidate(idx);
    }
    for (const alias of aliases) {
      const aList = idxData.tokenPostings.get(alias);
      if (aList) {
        for (const idx of aList) addCandidate(idx);
      }
    }
    if (pk && pk.length >= 2) {
      const pList = idxData.phoneticPostings.get(pk);
      if (pList) {
        for (const idx of pList) addCandidate(idx);
      }
    }
  }

  // Fallback fuzzy prefix/edit-distance token scan if candidate pool is tiny (< 10)
  if (candidateScores.size < 10) {
    for (const { qt } of expandedTokensPerQueryToken) {
      if (qt.length < 3) continue;
      for (const [vocabTok, list] of idxData.tokenPostings.entries()) {
        if (
          vocabTok.startsWith(qt) ||
          qt.startsWith(vocabTok) ||
          (vocabTok.length >= 3 && levenshteinBounded(qt, vocabTok, 2) <= 2)
        ) {
          for (const idx of list) addCandidate(idx);
        }
      }
    }
  }

  const normalizedQueryJoined = queryTokens.join(' ');
  const scored = [];

  for (const idx of candidateScores.keys()) {
    const pTokens = idxData.productTokens[idx];
    const pPhonetics = idxData.productPhonetics[idx];
    const pNorm = idxData.productNormStrings[idx];
    const metrics = data.product_metrics[idx];
    const sold6m = metrics[3] || 0;
    const rev6m = metrics[4] || 0;
    const stockQty = metrics[6] || 0;

    if (branchFilter) {
      const bIdx = data.branch_index.indexOf(branchFilter);
      if (bIdx === -1 || !metrics[10]?.[bIdx]) continue;
    }

    let score = 0;
    let exactHits = 0;
    let aliasHits = 0;
    let phoneticHits = 0;
    let fuzzyHits = 0;
    let matchedTokens = 0;

    if (pNorm === normalizedQueryJoined) {
      score += 120;
    } else if (pNorm.includes(normalizedQueryJoined)) {
      score += 55;
    }

    for (const { qt, aliases, pk } of expandedTokensPerQueryToken) {
      const hasDigit = /\d/.test(qt);

      if (pTokens.includes(qt)) {
        score += hasDigit ? 36 : 24;
        exactHits++;
        matchedTokens++;
        continue;
      }

      const aliasHit = aliases.some((a) => pTokens.includes(a));
      if (aliasHit) {
        score += hasDigit ? 28 : 20;
        aliasHits++;
        matchedTokens++;
        continue;
      }

      if (pk && pk.length >= 2 && pPhonetics.includes(pk)) {
        score += hasDigit ? 22 : 16;
        phoneticHits++;
        matchedTokens++;
        continue;
      }

      // Substring or Levenshtein fuzzy match against individual product tokens
      let bestTokenScore = 0;
      for (const pt of pTokens) {
        if (pt.length >= 3 && qt.length >= 3) {
          if (pt.includes(qt) || qt.includes(pt)) {
            bestTokenScore = Math.max(bestTokenScore, 14);
          } else {
            const dist = levenshteinBounded(qt, pt, qt.length >= 5 ? 2 : 1);
            if (dist === 1) bestTokenScore = Math.max(bestTokenScore, 13);
            else if (dist === 2) bestTokenScore = Math.max(bestTokenScore, 9);
          }
        }
      }
      if (bestTokenScore > 0) {
        score += bestTokenScore;
        fuzzyHits++;
        matchedTokens++;
      } else if (hasDigit) {
        // Penalize missing explicit model numbers (e.g. searching "A55" shouldn't favor "A35" over "A55")
        score -= 22;
      }
    }

    if (matchedTokens === 0) continue;

    // Coverage bonus when all query tokens matched
    if (matchedTokens === queryTokens.length) {
      score += 25;
    }

    // Small popularity & active-stock tie-breaker so commercial items outrank dead variants
    score += Math.log10(1 + sold6m) * 2.5 + Math.log10(1 + rev6m / 100) * 1.2 + (stockQty > 0 ? 1.5 : 0);

    let matchType = 'fuzzy';
    if (exactHits === queryTokens.length) matchType = 'exact';
    else if (aliasHits > 0 && exactHits + aliasHits === queryTokens.length) matchType = 'alias_expansion';
    else if (phoneticHits > 0) matchType = 'phonetic';

    scored.push({ idx, score, matchType });
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, limit).map((s) => hydrateProductResult(s.idx, s.score, s.matchType, data));

  return {
    query: rawQuery,
    normalized_tokens: queryTokens,
    branch_filter: branchFilter,
    total_candidates_matched: scored.length,
    matches: top,
  };
}

// CamelCase aliases for convenience in JS imports
export const getBranchSummary = get_branch_summary;
export const getDeadStock = get_dead_stock;
export const getTransferRecommendations = get_transfer_recommendations;
export const searchProductPerformance = search_product_performance;

/**
 * Gemini Function Calling tool declarations matching the exact MCP tool schemas.
 */
export const GEMINI_TOOL_DECLARATIONS = [
  {
    name: 'get_branch_summary',
    description:
      'Get deterministic 6-month revenue, unit velocity, 30-day recent sales, stock value, and dead-stock summary overall or for a specific store branch.',
    parameters: {
      type: 'OBJECT',
      properties: {
        branchName: {
          type: 'STRING',
          description:
            'Optional branch name or shorthand (e.g. "TECH B3", "B6", "Thara 1", "LJ", "Office"). Omit for all-branch overview.',
        },
      },
    },
  },
  {
    name: 'get_dead_stock',
    description:
      'Get slow-moving and dead-stock physical inventory items (high stock, zero recent 30-day sales) with locked capital in INR.',
    parameters: {
      type: 'OBJECT',
      properties: {
        branchName: {
          type: 'STRING',
          description: 'Optional branch name filter. Omit to see top dead stock across all branches.',
        },
        limit: {
          type: 'INTEGER',
          description: 'Maximum number of dead stock items to return (default 15, max 100).',
        },
      },
    },
  },
  {
    name: 'get_transfer_recommendations',
    description:
      'Get deterministic inter-branch stock transfer recommendations moving stagnant excess stock from one branch to a fast-moving low-stock branch.',
    parameters: {
      type: 'OBJECT',
      properties: {
        limit: {
          type: 'INTEGER',
          description: 'Maximum number of transfer recommendations to return (default 10, max 100).',
        },
        branchName: {
          type: 'STRING',
          description: 'Optional branch name to filter transfers involving that branch.',
        },
      },
    },
  },
  {
    name: 'search_product_performance',
    description:
      'Search any mobile phone or accessory model using fuzzy/phonetic matching against the 50k+ product catalog and return 6-month sales, revenue, velocity, and per-branch stock.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Product or model name query (handles voice typos and abbreviations like "iPhone 20w adapter", "Samsung 45w charger", "Realme buds T200").',
        },
        branchName: {
          type: 'STRING',
          description: 'Optional branch filter.',
        },
        limit: {
          type: 'INTEGER',
          description: 'Max matching products to return (default 8, max 25).',
        },
      },
      required: ['query'],
    },
  },
];

/**
 * Unified async dispatcher for Gemini Function Calling in the frontend.
 */
export async function executeShopToolCall(toolName, args = {}) {
  await preloadShopIntelligence();
  switch (toolName) {
    case 'get_branch_summary':
      return get_branch_summary(args?.branchName);
    case 'get_dead_stock':
      return get_dead_stock(args?.branchName, args?.limit);
    case 'get_transfer_recommendations':
      return get_transfer_recommendations(args?.limit, args?.branchName);
    case 'search_product_performance':
      return search_product_performance(args?.query, {
        branchName: args?.branchName,
        limit: args?.limit,
      });
    default:
      return { error: `Unknown shop tool: ${toolName}` };
  }
}

/**
 * Returns up to 50 keyterms (<= 64 chars each) combining branch names and top products
 * for Sarvam saaras:v4 noisy-room keyterm biasing.
 */
export async function getTopVoiceKeyterms(limit = 50) {
  const data = await preloadShopIntelligence();
  const terms = [];
  const seen = new Set();

  const addTerm = (raw) => {
    if (terms.length >= limit) return;
    const clean = String(raw || '')
      .replace(/\|.*$/, '')
      .trim()
      .slice(0, 64);
    if (!clean || clean.length < 2) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    terms.push(clean);
  };

  for (const b of data.branch_index || []) {
    addTerm(b);
  }
  for (const item of data.fast_moving_items?.by_revenue || []) {
    addTerm(item.product);
    if (terms.length >= limit) break;
  }
  for (const item of data.fast_moving_items?.by_unit_velocity || []) {
    addTerm(item.product);
    if (terms.length >= limit) break;
  }
  for (const name of data.product_catalog || []) {
    addTerm(name);
    if (terms.length >= limit) break;
  }

  return terms;
}
