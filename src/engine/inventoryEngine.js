/**
 * Deterministic Retail Inventory & Daily Sales Calculation Engine.
 * All financial and inventory metrics are computed via exact arithmetic — never guessed.
 */

import { BRANCH_META } from '../data/sampleStoreData.js';

export const STOCKOUT_DAYS_THRESHOLD = 3;
export const SLOW_MOVING_DAYS_THRESHOLD = 30;
export const STALE_SALE_DAYS_THRESHOLD = 14;
export const SURPLUS_DAYS_THRESHOLD = 14;
export const MIN_SOURCE_KEEP_DAYS = 5;
export const TARGET_DEST_DAYS = 10;

/**
 * Formats numbers using Indian Rupee numbering (e.g. ₹3,85,000).
 */
export function formatInr(value) {
  const num = Math.round(Number(value) || 0);
  return `₹${num.toLocaleString('en-IN')}`;
}

/**
 * Computes days of stock cover safely.
 */
export function computeDaysOfCover(stockQty, avgDailySales) {
  if (!avgDailySales || avgDailySales <= 0) {
    return stockQty > 0 ? 999 : 0;
  }
  return Number((stockQty / avgDailySales).toFixed(1));
}

/**
 * Enriches each store row with deterministic inventory health metrics.
 */
export function enrichInventoryRows(rows) {
  return rows.map((row) => {
    const days_of_cover = computeDaysOfCover(row.stock_qty, row.avg_daily_sales);
    const locked_capital = Math.round(row.stock_qty * row.unit_cost);
    const is_stockout_risk = days_of_cover <= STOCKOUT_DAYS_THRESHOLD;
    const is_stale_sale = row.days_since_last_sale >= STALE_SALE_DAYS_THRESHOLD;
    const is_slow_moving =
      days_of_cover >= SLOW_MOVING_DAYS_THRESHOLD || is_stale_sale;

    return {
      ...row,
      days_of_cover,
      locked_capital,
      is_stockout_risk,
      is_stale_sale,
      is_slow_moving,
    };
  });
}

/**
 * Deterministically computes branch-to-branch transfer recommendations.
 * Rule: Move surplus units from any branch with days_of_cover > 14
 * to a stockout branch (days_of_cover <= 3) while keeping >= 5 days of cover at source.
 */
export function computeTransferRecommendations(enrichedRows) {
  const stockouts = enrichedRows.filter((r) => r.is_stockout_risk);
  const recommendations = [];

  for (const dest of stockouts) {
    const candidates = enrichedRows
      .filter(
        (r) =>
          r.sku.toLowerCase() === dest.sku.toLowerCase() &&
          r.branch.toLowerCase() !== dest.branch.toLowerCase() &&
          r.days_of_cover > SURPLUS_DAYS_THRESHOLD
      )
      .sort((a, b) => b.days_of_cover - a.days_of_cover);

    if (candidates.length === 0) continue;

    const source = candidates[0];
    const minKeepUnits = Math.ceil(MIN_SOURCE_KEEP_DAYS * source.avg_daily_sales);
    const availableSurplus = Math.max(0, source.stock_qty - minKeepUnits);
    if (availableSurplus <= 0) continue;

    const idealDestUnits = Math.max(
      dest.stock_qty + 1,
      Math.ceil(TARGET_DEST_DAYS * dest.avg_daily_sales)
    );
    const neededUnits = Math.max(1, idealDestUnits - dest.stock_qty);
    const transferUnits = Math.min(availableSurplus, neededUnits);

    if (transferUnits <= 0) continue;

    const sourceAfterUnits = source.stock_qty - transferUnits;
    const destAfterUnits = dest.stock_qty + transferUnits;

    recommendations.push({
      id: `${source.branch}-${dest.branch}-${dest.sku}`,
      sku: dest.sku,
      fromBranch: source.branch,
      toBranch: dest.branch,
      units: transferUnits,
      sourceStockBefore: source.stock_qty,
      sourceStockAfter: sourceAfterUnits,
      sourceCoverBefore: source.days_of_cover,
      sourceCoverAfter: computeDaysOfCover(sourceAfterUnits, source.avg_daily_sales),
      destStockBefore: dest.stock_qty,
      destStockAfter: destAfterUnits,
      destCoverBefore: dest.days_of_cover,
      destCoverAfter: computeDaysOfCover(destAfterUnits, dest.avg_daily_sales),
      unitCost: dest.unit_cost,
      transferValueInr: transferUnits * dest.unit_cost,
    });
  }

  return recommendations;
}

/**
 * Computes slow-moving & dead-stock capital metrics.
 * Separates stagnant dead-stock (days_since_last_sale >= 14, e.g. ₹18,500 accessories)
 * from high-cover transferable surplus (days_of_cover >= 30).
 */
export function computeSlowMovingSummary(enrichedRows) {
  const allSlowMoving = enrichedRows.filter((r) => r.is_slow_moving);
  const deadStockItems = enrichedRows.filter((r) => r.is_stale_sale);
  const surplusOnlyItems = enrichedRows.filter(
    (r) => r.days_of_cover >= SLOW_MOVING_DAYS_THRESHOLD && !r.is_stale_sale
  );

  const deadStockLockedInr = deadStockItems.reduce(
    (sum, item) => sum + item.locked_capital,
    0
  );
  const totalSlowMovingInr = allSlowMoving.reduce(
    (sum, item) => sum + item.locked_capital,
    0
  );

  return {
    allSlowMoving,
    deadStockItems,
    surplusOnlyItems,
    deadStockLockedInr,
    totalSlowMovingInr,
  };
}

/**
 * Deterministically aggregates daily sales across unique branches.
 */
export function computeDailySalesSummary(rows) {
  const branchMap = new Map();

  for (const row of rows) {
    const existing = branchMap.get(row.branch);
    const sales = Number(row.today_sales_inr) || 0;
    if (!existing || sales > existing.today_sales_inr) {
      branchMap.set(row.branch, {
        branch: row.branch,
        today_sales_inr: sales,
      });
    }
  }

  const branches = Array.from(branchMap.values()).sort(
    (a, b) => b.today_sales_inr - a.today_sales_inr
  );

  const totalSalesInr = branches.reduce((sum, b) => sum + b.today_sales_inr, 0);
  const highestBranch = branches[0] || null;
  const lowestBranch = branches[branches.length - 1] || null;

  return {
    branches,
    totalSalesInr,
    highestBranch,
    lowestBranch,
  };
}

/**
 * Full deterministic store snapshot used by UI, parser, and voice responses.
 */
export function computeStoreSnapshot(rawRows) {
  const enrichedRows = enrichInventoryRows(rawRows);
  const stockoutRisks = enrichedRows.filter((r) => r.is_stockout_risk);
  const slowMovingSummary = computeSlowMovingSummary(enrichedRows);
  const transferRecommendations = computeTransferRecommendations(enrichedRows);
  const salesSummary = computeDailySalesSummary(rawRows);

  const uniqueBranches = Array.from(new Set(rawRows.map((r) => r.branch)));
  const uniqueSkus = Array.from(new Set(rawRows.map((r) => r.sku)));

  return {
    enrichedRows,
    stockoutRisks,
    slowMovingSummary,
    transferRecommendations,
    salesSummary,
    uniqueBranches,
    uniqueSkus,
  };
}

/**
 * Finds rows matching a given SKU (and optional branch).
 */
export function findSkuRows(enrichedRows, sku, branch = null) {
  return enrichedRows.filter((row) => {
    const skuMatch = row.sku.toLowerCase() === sku.toLowerCase();
    const branchMatch = branch
      ? row.branch.toLowerCase() === branch.toLowerCase()
      : true;
    return skuMatch && branchMatch;
  });
}

/**
 * Builds the pre-filled Tanglish/English WhatsApp transfer draft with wa.me link.
 */
export function buildWhatsAppDraft(transfer) {
  if (!transfer) return null;

  const fromManager = BRANCH_META[transfer.fromBranch]?.manager || 'Branch Manager';
  const toManager = BRANCH_META[transfer.toBranch]?.manager || 'Branch Manager';

  const message = [
    `Vanakkam ${fromManager} (${transfer.fromBranch} Branch),`,
    `Immediate stock transfer request via FRAI:`,
    `• Item: ${transfer.sku}`,
    `• Qty: ${transfer.units} units`,
    `• From: ${transfer.fromBranch} (${transfer.sourceStockBefore} -> ${transfer.sourceStockAfter} left, ${transfer.sourceCoverAfter}d safe cover)`,
    `• To: ${transfer.toBranch} (${toManager} - currently only ${transfer.destStockBefore} left, ${transfer.destCoverBefore}d cover)`,
    `Please dispatch today & confirm on WhatsApp. Nandri!`,
  ].join('\n');

  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(message)}`;

  return {
    transfer,
    fromManager,
    toManager,
    message,
    whatsappUrl,
  };
}
