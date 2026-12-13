#!/usr/bin/env node
/**
 * Deterministic BillTime ERP Excel Parser for FRAI.
 *
 * Parses all Excel/SpreadsheetML files in raw_data/, auto-detects columns
 * (branch/store, product/model, category, quantity sold, revenue/price, stock, date),
 * and generates src/data/shop_intelligence.json.
 *
 * Uses `xlsx` for binary .xls/.xlsx/.csv workbooks and a low-memory streaming
 * parser for huge SpreadsheetML 2003 XML (.xls) exports (300MB+).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const RAW_DATA_DIR = path.join(ROOT_DIR, 'raw_data');
const OUTPUT_PATH = path.join(ROOT_DIR, 'src', 'data', 'shop_intelligence.json');

const NON_PHYSICAL_CATEGORIES = new Set([
  'WARRANTY POLICY',
  'WARRANTY',
  'SER',
  'SERVICE',
  'OGSERVICE',
  'SER1',
  'OFFER',
]);

const ERP_STOCK_ANOMALY_THRESHOLD = 50000;
const WAREHOUSE_LOCATIONS = new Set(['OFFICE']);

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function parseNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  if (raw === null || raw === undefined) return 0;
  const str = String(raw).trim();
  if (!str || str === '--' || str === '-') return 0;
  const cleaned = str.replace(/[^0-9.-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.') return 0;
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) ? num : 0;
}

function decodeXmlEntities(str) {
  if (!str || str.indexOf('&') === -1) return str;
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
}

/**
 * Parses DD-MM-YYYY [HH:mm], YYYY-MM-DD, or Excel serial date into YYYY-MM-DD.
 */
function parseIsoDate(raw) {
  if (raw === null || raw === undefined || raw === '') return '';
  if (typeof raw === 'number' && raw > 20000 && raw < 80000) {
    const utcDays = Math.floor(raw - 25569);
    const d = new Date(utcDays * 86400000);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
  }
  const s = String(raw).trim();
  let m = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
  if (m) {
    const [, dd, mm, yyyy] = m;
    return `${yyyy}-${mm}-${dd}`;
  }
  m = s.match(/^(\d{4})[-/](\d{2})[-/](\d{2})/);
  if (m) {
    const [, yyyy, mm, dd] = m;
    return `${yyyy}-${mm}-${dd}`;
  }
  return '';
}

function daysBetweenIso(isoEarlier, isoLater) {
  if (!isoEarlier || !isoLater) return null;
  const t1 = Date.parse(`${isoEarlier}T00:00:00Z`);
  const t2 = Date.parse(`${isoLater}T00:00:00Z`);
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return null;
  return Math.max(0, Math.round((t2 - t1) / 86400000));
}

function shiftIsoDays(isoDate, deltaDays) {
  const t = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(t)) return isoDate;
  return new Date(t + deltaDays * 86400000).toISOString().slice(0, 10);
}

/**
 * Auto-detects canonical column indices from an arbitrary header row.
 */
function detectColumns(headers) {
  const norm = headers.map((h) => String(h || '').trim().toLowerCase().replace(/\s+/g, ' '));

  const findExactOrInclude = (exactList, includeList = []) => {
    for (const candidate of exactList) {
      const idx = norm.indexOf(candidate);
      if (idx !== -1) return idx;
    }
    for (const sub of includeList) {
      const idx = norm.findIndex((h) => h.includes(sub));
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const cols = {
    branch: findExactOrInclude(['business location', 'location', 'branch', 'store', 'shop'], ['location', 'branch']),
    product: findExactOrInclude(['product', 'product name', 'item', 'item name'], ['product']),
    model: findExactOrInclude(['model']),
    sku: findExactOrInclude(['sku', 'item code', 'product code']),
    brand: findExactOrInclude(['brand']),
    category: findExactOrInclude(['category']),
    subCategory: findExactOrInclude(['sub category', 'subcategory']),
    quantity: findExactOrInclude(['quantity', 'qty', 'sold qty']),
    totalUnitSold: findExactOrInclude(['total unit sold', 'units sold']),
    revenue: findExactOrInclude(['total', 'price inc. tax', 'subtotal', 'net amount', 'amount'], ['total']),
    unitPrice: findExactOrInclude(['unit price', 'selling price', 'sale price']),
    purchasePrice: findExactOrInclude(['unit purchase price', 'purchase price', 'cost price', 'wp']),
    stock: findExactOrInclude(['current stock', 'stock', 'qty on hand'], ['current stock']),
    stockValuePurchase: findExactOrInclude(['current stock value (by purchase price)'], ['by purchase price']),
    stockValueSale: findExactOrInclude(['current stock value (by sale price)'], ['by sale price']),
    potentialProfit: findExactOrInclude(['potential profit']),
    mrp: findExactOrInclude(['mrp']),
    date: findExactOrInclude(['date', 'transaction date', 'bill date']),
    invoiceNo: findExactOrInclude(['invoice no.', 'invoice no', 'bill no']),
    supplier: findExactOrInclude(['supplier', 'vendor']),
    referenceNo: findExactOrInclude(['reference no', 'ref no']),
  };

  let reportType = 'unknown';
  if (cols.stock !== -1 || cols.stockValuePurchase !== -1) {
    reportType = 'stock';
  } else if (cols.invoiceNo !== -1 || cols.unitPrice !== -1) {
    reportType = 'sell';
  } else if (cols.supplier !== -1 || cols.referenceNo !== -1 || norm.includes('unit purchase price')) {
    reportType = 'purchase';
  }

  return { reportType, cols, headers };
}

/**
 * Parses a single SpreadsheetML <Row>...</Row> XML string into cell values.
 * Handles ss:Index sparse cells and self-closing <Cell/> tags.
 */
function parseSpreadsheetMlRow(rowXml) {
  const values = [];
  const cellRegex = /<Cell([^>]*)\/>|<Cell([^>]*)>([\s\S]*?)<\/Cell>/g;
  let match;
  while ((match = cellRegex.exec(rowXml)) !== null) {
    const attrs = match[1] ?? match[2] ?? '';
    const inner = match[3] ?? '';
    const idxMatch = attrs.match(/ss:Index="(\d+)"/);
    if (idxMatch) {
      const targetIdx = Number.parseInt(idxMatch[1], 10) - 1;
      while (values.length < targetIdx) values.push('');
    }
    if (!inner) {
      values.push('');
      continue;
    }
    const dataMatch = inner.match(/<Data[^>]*>([\s\S]*?)<\/Data>/);
    const rawVal = dataMatch ? decodeXmlEntities(dataMatch[1].trim()) : '';
    values.push(rawVal);
  }
  return values;
}

function isSpreadsheetMlXml(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(1024);
    const bytesRead = fs.readSync(fd, buf, 0, 1024, 0);
    const head = buf.subarray(0, bytesRead).toString('utf8');
    return head.includes('<?xml') && head.includes('schemas-microsoft-com:office:spreadsheet');
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Streams rows from an Excel/SpreadsheetML file without loading 300MB XML into V8 heap.
 */
async function streamWorkbookRows(filePath, onHeader, onRow) {
  if (isSpreadsheetMlXml(filePath)) {
    const rs = fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 1024 * 1024 });
    let leftover = '';
    let detected = null;
    let dataRows = 0;

    for await (const chunk of rs) {
      const combined = leftover + chunk;
      let cursor = 0;
      while (true) {
        const start = combined.indexOf('<Row', cursor);
        if (start === -1) {
          leftover = combined.slice(cursor);
          break;
        }
        const end = combined.indexOf('</Row>', start);
        if (end === -1) {
          leftover = combined.slice(start);
          break;
        }
        const rowXml = combined.slice(start, end + 6);
        const cells = parseSpreadsheetMlRow(rowXml);
        if (!detected) {
          detected = detectColumns(cells);
          onHeader(detected);
        } else {
          dataRows++;
          onRow(cells, detected);
        }
        cursor = end + 6;
      }
    }
    return { detected, dataRows };
  }

  // Standard binary .xls / .xlsx / .csv fallback via xlsx library
  const workbook = XLSX.readFile(filePath, { dense: true });
  const firstSheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  if (rows.length === 0) {
    throw new Error(`Empty workbook: ${filePath}`);
  }
  const detected = detectColumns(rows[0]);
  onHeader(detected);
  let dataRows = 0;
  for (let i = 1; i < rows.length; i++) {
    dataRows++;
    onRow(rows[i], detected);
  }
  return { detected, dataRows };
}

function cleanProductName(rawProduct, rawModel) {
  const prod = String(rawProduct || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\|+\s*$/, '')
    .replace(/^\s*\|+/, '')
    .trim();
  if (prod) return prod;
  return String(rawModel || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\|+\s*$/, '')
    .trim();
}

function getOrCreateBranch(branchStatsMap, branchName) {
  let b = branchStatsMap.get(branchName);
  if (!b) {
    b = {
      branch: branchName,
      is_warehouse: WAREHOUSE_LOCATIONS.has(branchName.toUpperCase()),
      revenue_6m: 0,
      units_sold_6m: 0,
      transactions_6m: 0,
      recent_30d_revenue: 0,
      recent_30d_units: 0,
      purchases_6m_value: 0,
      purchases_6m_units: 0,
      current_stock_units: 0,
      stock_value_cost: 0,
      stock_value_sale: 0,
      skus_in_stock: new Set(),
      categories_rev: new Map(),
      top_products: new Map(), // product -> { sold, rev }
    };
    branchStatsMap.set(branchName, b);
  }
  return b;
}

function getOrCreateProduct(productMap, productName) {
  let p = productMap.get(productName);
  if (!p) {
    p = {
      name: productName,
      sku: '',
      brand: '',
      category: '',
      sub_category: '',
      model: '',
      sold_6m: 0,
      revenue_6m: 0,
      transactions_6m: 0,
      purchased_6m: 0,
      purchase_cost_6m: 0,
      current_stock: 0,
      stock_value_cost: 0,
      stock_value_sale: 0,
      mrp: 0,
      last_sale_date: '',
      first_sale_date: '',
      sale_dates_recent_check: [], // deferred via second pass or cutoff? Wait: we track monthly/day buckets!
      sold_by_month: new Map(),
      last_sale_by_branch: new Map(),
      branches: new Map(), // branch -> { sold, rev, stock, stockCost, stockSale, erpSold, recent30d }
    };
    productMap.set(productName, p);
  }
  return p;
}

function getOrCreateProductBranch(prodObj, branchName) {
  let pb = prodObj.branches.get(branchName);
  if (!pb) {
    pb = {
      sold: 0,
      rev: 0,
      stock: 0,
      stockCost: 0,
      stockSale: 0,
      erpSold: 0,
      recent30dSold: 0,
      recent30dRev: 0,
    };
    prodObj.branches.set(branchName, pb);
  }
  return pb;
}

async function main() {
  const startTime = Date.now();
  if (!fs.existsSync(RAW_DATA_DIR)) {
    throw new Error(`raw_data directory not found at ${RAW_DATA_DIR}`);
  }

  const files = fs
    .readdirSync(RAW_DATA_DIR)
    .filter((f) => /\.(xls|xlsx|xlsm|csv)$/i.test(f))
    .sort();

  if (files.length === 0) {
    throw new Error(`No Excel files found in ${RAW_DATA_DIR}`);
  }

  console.log(`Found ${files.length} Excel file(s) in raw_data/:`);
  for (const f of files) console.log(`  - ${f}`);

  const branchStats = new Map();
  const productMap = new Map();
  const monthlyStats = new Map(); // YYYY-MM -> { revenue, units, transactions }
  const sellTransactionsForRecent = []; // Lightweight tuples only if needed, OR two-pass?
  // Wait: to avoid holding 172k objects in RAM, we know sell maxDate is discovered in pass 1,
  // OR we can store [productNameIdx, branchName, isoDate, qty, rev] in a compact array (~172k tiny refs)
  // OR simply store per-(product, branch) date buckets YYYY-MM-DD? Wait: 172k rows across 6 months:
  // tracking last_14_dates or storing compact [prodObj, pb, branchObj, isoDate, qty, rev] for 172k rows is ~15MB RAM!
  // Let's check: even simpler, store `recent_buckets` per month or exact date array? Let's keep a lightweight array of
  // [prodObj, pb, branchObj, isoDate, qty, rev]? No, 172k tuples in V8 is ~12MB! Totally tiny and gives exact 30-day cutoff!
  const recentSaleEvents = [];

  const fileSummaries = [];
  const excludedAnomalies = [];
  let minSaleDate = '';
  let maxSaleDate = '';
  let minPurchaseDate = '';
  let maxPurchaseDate = '';
  let totalSellQty = 0;
  let totalSellRev = 0;
  let totalSellTx = 0;
  let totalPurchaseQty = 0;
  let totalPurchaseVal = 0;

  for (const file of files) {
    const filePath = path.join(RAW_DATA_DIR, file);
    let detectedMeta = null;
    const t0 = Date.now();

    const { dataRows } = await streamWorkbookRows(
      filePath,
      (detected) => {
        detectedMeta = detected;
        console.log(`\nParsing [${file}] -> detected reportType="${detected.reportType}"`);
        console.log('  Auto-detected column indices:', JSON.stringify(detected.cols));
      },
      (row, detected) => {
        const c = detected.cols;
        const branch = String(row[c.branch] || 'Unknown').trim();
        const productName = cleanProductName(row[c.product], row[c.model]);
        if (!productName) return;

        const category = String(row[c.category] || '').trim().toUpperCase();
        const subCategory = String(row[c.subCategory] || '').trim().toUpperCase();
        const brand = String(row[c.brand] || '').trim();
        const sku = String(row[c.sku] || '').trim();
        const model = String(row[c.model] || '').trim();

        const prod = getOrCreateProduct(productMap, productName);
        if (!prod.sku && sku) prod.sku = sku;
        if (!prod.brand && brand) prod.brand = brand;
        if (!prod.category && category) prod.category = category;
        if (!prod.sub_category && subCategory) prod.sub_category = subCategory;
        if (!prod.model && model) prod.model = model;

        const bObj = getOrCreateBranch(branchStats, branch);
        const pb = getOrCreateProductBranch(prod, branch);

        if (detected.reportType === 'sell') {
          const qty = parseNumber(row[c.quantity]);
          const rev = parseNumber(row[c.revenue]);
          const mrp = c.mrp !== -1 ? parseNumber(row[c.mrp]) : 0;
          const isoDate = c.date !== -1 ? parseIsoDate(row[c.date]) : '';

          if (mrp > prod.mrp) prod.mrp = mrp;
          totalSellQty += qty;
          totalSellRev += rev;
          totalSellTx += 1;

          bObj.revenue_6m += rev;
          bObj.units_sold_6m += qty;
          bObj.transactions_6m += 1;
          if (category) {
            bObj.categories_rev.set(category, (bObj.categories_rev.get(category) || 0) + rev);
          }
          const bProd = bObj.top_products.get(productName) || { sold: 0, rev: 0 };
          bProd.sold += qty;
          bProd.rev += rev;
          bObj.top_products.set(productName, bProd);

          prod.sold_6m += qty;
          prod.revenue_6m += rev;
          prod.transactions_6m += 1;
          pb.sold += qty;
          pb.rev += rev;

          if (isoDate) {
            if (!minSaleDate || isoDate < minSaleDate) minSaleDate = isoDate;
            if (!maxSaleDate || isoDate > maxSaleDate) maxSaleDate = isoDate;
            if (!prod.first_sale_date || isoDate < prod.first_sale_date) prod.first_sale_date = isoDate;
            if (!prod.last_sale_date || isoDate > prod.last_sale_date) prod.last_sale_date = isoDate;
            const prevBranchDate = prod.last_sale_by_branch.get(branch) || '';
            if (!prevBranchDate || isoDate > prevBranchDate) prod.last_sale_by_branch.set(branch, isoDate);

            const monthKey = isoDate.slice(0, 7);
            const mStat = monthlyStats.get(monthKey) || { month: monthKey, revenue: 0, units: 0, transactions: 0 };
            mStat.revenue += rev;
            mStat.units += qty;
            mStat.transactions += 1;
            monthlyStats.set(monthKey, mStat);

            recentSaleEvents.push([prod, pb, bObj, isoDate, qty, rev]);
          }
        } else if (detected.reportType === 'purchase') {
          const qty = parseNumber(row[c.quantity]);
          const val = parseNumber(row[c.revenue]); // Subtotal
          const isoDate = c.date !== -1 ? parseIsoDate(row[c.date]) : '';

          totalPurchaseQty += qty;
          totalPurchaseVal += val;
          bObj.purchases_6m_units += qty;
          bObj.purchases_6m_value += val;
          prod.purchased_6m += qty;
          prod.purchase_cost_6m += val;

          if (isoDate) {
            if (!minPurchaseDate || isoDate < minPurchaseDate) minPurchaseDate = isoDate;
            if (!maxPurchaseDate || isoDate > maxPurchaseDate) maxPurchaseDate = isoDate;
          }
        } else if (detected.reportType === 'stock') {
          const stockQty = parseNumber(row[c.stock]);
          const stockCost = c.stockValuePurchase !== -1 ? parseNumber(row[c.stockValuePurchase]) : 0;
          const stockSale = c.stockValueSale !== -1 ? parseNumber(row[c.stockValueSale]) : 0;
          const erpSold = c.totalUnitSold !== -1 ? parseNumber(row[c.totalUnitSold]) : 0;
          const mrp = c.mrp !== -1 ? parseNumber(row[c.mrp]) : 0;

          if (mrp > prod.mrp) prod.mrp = mrp;
          pb.erpSold += erpSold;

          const isNonPhysical = NON_PHYSICAL_CATEGORIES.has(category);
          const isWrapAnomaly = !isNonPhysical && stockQty >= ERP_STOCK_ANOMALY_THRESHOLD;

          if (isWrapAnomaly) {
            excludedAnomalies.push({
              branch,
              sku,
              product: productName,
              category,
              raw_stock: stockQty,
              raw_stock_value: round2(stockCost),
              reason: '16-bit ERP stock wrap-around anomaly (>= 50,000 units)',
            });
            return;
          }

          if (!isNonPhysical && stockQty > 0) {
            bObj.current_stock_units += stockQty;
            bObj.stock_value_cost += stockCost;
            bObj.stock_value_sale += stockSale;
            bObj.skus_in_stock.add(sku || productName);

            prod.current_stock += stockQty;
            prod.stock_value_cost += stockCost;
            prod.stock_value_sale += stockSale;
            pb.stock += stockQty;
            pb.stockCost += stockCost;
            pb.stockSale += stockSale;
          }
        }
      }
    );

    fileSummaries.push({
      file,
      report_type: detectedMeta?.reportType || 'unknown',
      data_rows: dataRows,
      headers_detected: detectedMeta?.headers || [],
      parse_ms: Date.now() - t0,
    });
  }

  // Compute exact 30-day recent sales using maxSaleDate
  const recentCutoffDate = maxSaleDate ? shiftIsoDays(maxSaleDate, -30) : '';
  const totalPeriodDays = minSaleDate && maxSaleDate ? (daysBetweenIso(minSaleDate, maxSaleDate) || 0) + 1 : 189;

  for (const [prod, pb, bObj, isoDate, qty, rev] of recentSaleEvents) {
    if (recentCutoffDate && isoDate >= recentCutoffDate) {
      pb.recent30dSold += qty;
      pb.recent30dRev += rev;
      bObj.recent_30d_units += qty;
      bObj.recent_30d_revenue += rev;
    }
  }

  // Compute Dead Stock (10 retail branches only) & Transfer Recommendations (Office warehouse first, then retail-to-retail)
  const allDeadStock = [];
  const branchDeadStockTotals = new Map(); // retail branch -> { count, valueCost, valueSale }
  const transferCandidates = [];
  const warehouseStockItems = [];

  for (const prod of productMap.values()) {
    const isNonPhysical = NON_PHYSICAL_CATEGORIES.has(prod.category);
    if (isNonPhysical) continue;

    // 1. Dead stock evaluation per retail branch + warehouse & inter-branch transfer candidates
    let officeEntry = null;
    const surplusBranches = [];
    const needyBranches = [];

    for (const [branch, pb] of prod.branches.entries()) {
      const isWarehouse = WAREHOUSE_LOCATIONS.has(branch.toUpperCase());

      if (isWarehouse && pb.stock > 0) {
        officeEntry = { branch, pb };
        warehouseStockItems.push({
          product: prod.name,
          sku: prod.sku,
          brand: prod.brand,
          category: prod.category,
          stock_qty: round2(pb.stock),
          stock_value_cost: round2(pb.stockCost),
        });
      }

      if (!isWarehouse && pb.stock > 0) {
        const lastBranchSale = prod.last_sale_by_branch.get(branch) || '';
        const daysSinceLastSale = lastBranchSale && maxSaleDate
          ? daysBetweenIso(lastBranchSale, maxSaleDate)
          : totalPeriodDays;
        const avgDailyBranchSales = pb.sold / totalPeriodDays;
        const daysOfCover = avgDailyBranchSales > 0 ? round2(pb.stock / avgDailyBranchSales) : 999;

        const isZeroSales = pb.sold === 0 && pb.erpSold === 0;
        const isStagnant = pb.recent30dSold === 0 && (isZeroSales || (daysSinceLastSale >= 45 && daysOfCover >= 60));

        if (pb.stock >= 2 && pb.stockCost > 0 && isStagnant) {
          const item = {
            branch,
            product: prod.name,
            sku: prod.sku,
            brand: prod.brand,
            category: prod.category,
            sub_category: prod.sub_category,
            stock_qty: Math.round(pb.stock * 100) / 100,
            locked_capital_cost: round2(pb.stockCost),
            stock_value_sale: round2(pb.stockSale),
            unit_cost: round2(pb.stockCost / pb.stock),
            sold_6m: round2(pb.sold),
            recent_30d_sold: round2(pb.recent30dSold),
            last_sale_date: lastBranchSale || null,
            days_since_last_sale: daysSinceLastSale,
            days_of_cover: daysOfCover,
            status: isZeroSales ? 'zero_sales_6m' : 'stagnant_recent',
          };
          allDeadStock.push(item);

          const bt = branchDeadStockTotals.get(branch) || { count: 0, valueCost: 0, valueSale: 0 };
          bt.count += 1;
          bt.valueCost += pb.stockCost;
          bt.valueSale += pb.stockSale;
          branchDeadStockTotals.set(branch, bt);
        }

        // Retail branch surplus candidate for inter-branch transfer (exclude Office warehouse)
        if (pb.stock >= 3 && pb.recent30dSold === 0 && (pb.sold <= 1 || daysOfCover >= 60)) {
          surplusBranches.push({ branch, pb, daysOfCover });
        }
      }

      // Retail branch demand/stockout candidate (exclude Office warehouse)
      if (!isWarehouse && pb.stock <= 2 && (pb.sold >= 5 || pb.recent30dSold >= 2)) {
        const avgDaily = pb.sold / totalPeriodDays;
        const daysCover = avgDaily > 0 ? pb.stock / avgDaily : 999;
        if (daysCover <= 10 || pb.stock === 0) {
          needyBranches.push({ branch, pb, avgDaily, daysCover });
        }
      }
    }

    // 2. Pull from Central Warehouse (Office) first if available, else pair surplus retail branch
    if (needyBranches.length > 0) {
      needyBranches.sort((a, b) => (b.pb.sold - a.pb.sold) || (a.pb.stock - b.pb.stock));
      const dest = needyBranches[0];

      const officeAvailable = officeEntry ? Math.floor(officeEntry.pb.stock - 1) : 0;
      if (officeEntry && officeAvailable >= 1) {
        const targetDestUnits = Math.max(2, Math.ceil(dest.avgDaily * 14) - dest.pb.stock);
        const transferUnits = Math.min(officeAvailable, Math.max(1, targetDestUnits));
        if (transferUnits >= 1) {
          const avgSellingPrice = dest.pb.sold > 0 ? dest.pb.rev / dest.pb.sold : (prod.mrp || 0);
          const unitCost = officeEntry.pb.stock > 0 ? officeEntry.pb.stockCost / officeEntry.pb.stock : 0;
          const transferValue = round2(transferUnits * (unitCost > 0 ? unitCost : avgSellingPrice));
          const estRevenueUnlock = round2(transferUnits * avgSellingPrice);

          transferCandidates.push({
            product: prod.name,
            sku: prod.sku,
            brand: prod.brand,
            category: prod.category,
            transfer_type: 'warehouse_replenishment',
            is_warehouse_source: true,
            from_branch: officeEntry.branch,
            from_stock: round2(officeEntry.pb.stock),
            from_sold_6m: round2(officeEntry.pb.sold),
            from_recent_30d_sold: round2(officeEntry.pb.recent30dSold),
            to_branch: dest.branch,
            to_stock: round2(dest.pb.stock),
            to_sold_6m: round2(dest.pb.sold),
            to_recent_30d_sold: round2(dest.pb.recent30dSold),
            to_daily_velocity: round2(dest.avgDaily),
            recommended_units: transferUnits,
            unit_cost: round2(unitCost),
            avg_selling_price: round2(avgSellingPrice),
            transfer_value_inr: transferValue,
            estimated_revenue_unlock_inr: estRevenueUnlock,
            impact_score: round2(estRevenueUnlock + dest.pb.sold * 25 + 500),
          });
        }
      } else if (surplusBranches.length > 0) {
        surplusBranches.sort((a, b) => (a.pb.sold - b.pb.sold) || (b.pb.stock - a.pb.stock));
        const source = surplusBranches[0];
        if (source.branch !== dest.branch) {
          const keepAtSource = source.pb.sold === 0 ? 1 : Math.max(1, Math.ceil(source.pb.sold / 6));
          const availableSurplus = Math.floor(source.pb.stock - keepAtSource);
          const targetDestUnits = Math.max(2, Math.ceil(dest.avgDaily * 14) - dest.pb.stock);
          const transferUnits = Math.min(availableSurplus, Math.max(1, targetDestUnits));

          if (transferUnits >= 1) {
            const avgSellingPrice = dest.pb.sold > 0 ? dest.pb.rev / dest.pb.sold : (prod.mrp || 0);
            const unitCost = source.pb.stock > 0 ? source.pb.stockCost / source.pb.stock : 0;
            const transferValue = round2(transferUnits * (unitCost > 0 ? unitCost : avgSellingPrice));
            const estRevenueUnlock = round2(transferUnits * avgSellingPrice);

            transferCandidates.push({
              product: prod.name,
              sku: prod.sku,
              brand: prod.brand,
              category: prod.category,
              transfer_type: 'inter_branch',
              is_warehouse_source: false,
              from_branch: source.branch,
              from_stock: round2(source.pb.stock),
              from_sold_6m: round2(source.pb.sold),
              from_recent_30d_sold: round2(source.pb.recent30dSold),
              to_branch: dest.branch,
              to_stock: round2(dest.pb.stock),
              to_sold_6m: round2(dest.pb.sold),
              to_recent_30d_sold: round2(dest.pb.recent30dSold),
              to_daily_velocity: round2(dest.avgDaily),
              recommended_units: transferUnits,
              unit_cost: round2(unitCost),
              avg_selling_price: round2(avgSellingPrice),
              transfer_value_inr: transferValue,
              estimated_revenue_unlock_inr: estRevenueUnlock,
              impact_score: round2(estRevenueUnlock + dest.pb.sold * 25 + (source.pb.sold === 0 ? 200 : 0)),
            });
          }
        }
      }
    }
  }

  allDeadStock.sort((a, b) => b.locked_capital_cost - a.locked_capital_cost);
  transferCandidates.sort(
    (a, b) => (Number(b.is_warehouse_source) - Number(a.is_warehouse_source)) || (b.impact_score - a.impact_score)
  );
  warehouseStockItems.sort((a, b) => b.stock_value_cost - a.stock_value_cost);

  // Build Summaries and separate the 10 Retail Branches from Central Warehouse ("Office")
  const allLocationSummaries = [...branchStats.values()]
    .map((b) => {
      const deadInfo = branchDeadStockTotals.get(b.branch) || { count: 0, valueCost: 0, valueSale: 0 };
      const topCategories = [...b.categories_rev.entries()]
        .sort((a, z) => z[1] - a[1])
        .slice(0, 6)
        .map(([category, revenue]) => ({ category, revenue: round2(revenue) }));

      const topProducts = [...b.top_products.entries()]
        .sort((a, z) => z[1].rev - a[1].rev)
        .slice(0, 10)
        .map(([product, stats]) => ({
          product,
          units_sold_6m: round2(stats.sold),
          revenue_6m: round2(stats.rev),
        }));

      return {
        branch: b.branch,
        is_warehouse: b.is_warehouse,
        revenue_6m: round2(b.revenue_6m),
        units_sold_6m: round2(b.units_sold_6m),
        transactions_6m: b.transactions_6m,
        avg_daily_revenue: round2(b.revenue_6m / totalPeriodDays),
        avg_daily_units: round2(b.units_sold_6m / totalPeriodDays),
        recent_30d_revenue: round2(b.recent_30d_revenue),
        recent_30d_units: round2(b.recent_30d_units),
        recent_30d_daily_revenue: round2(b.recent_30d_revenue / 30),
        purchases_6m_value: round2(b.purchases_6m_value),
        purchases_6m_units: round2(b.purchases_6m_units),
        current_stock_units: round2(b.current_stock_units),
        stock_value_cost: round2(b.stock_value_cost),
        stock_value_sale: round2(b.stock_value_sale),
        unique_skus_in_stock: b.skus_in_stock.size,
        dead_stock_items_count: b.is_warehouse ? 0 : deadInfo.count,
        dead_stock_value_cost: b.is_warehouse ? 0 : round2(deadInfo.valueCost),
        top_categories: topCategories,
        top_products: topProducts,
      };
    })
    .sort((a, b) => b.revenue_6m - a.revenue_6m);

  const branchList = allLocationSummaries.filter((b) => !b.is_warehouse);
  const centralWarehouseRaw = allLocationSummaries.find((b) => b.is_warehouse) || null;
  const centralWarehouse = centralWarehouseRaw
    ? {
        name: centralWarehouseRaw.branch,
        role: 'Central Storage Warehouse',
        current_stock_units: centralWarehouseRaw.current_stock_units,
        stock_value_cost: centralWarehouseRaw.stock_value_cost,
        stock_value_sale: centralWarehouseRaw.stock_value_sale,
        unique_skus_in_stock: centralWarehouseRaw.unique_skus_in_stock,
        purchases_6m_value: centralWarehouseRaw.purchases_6m_value,
        purchases_6m_units: centralWarehouseRaw.purchases_6m_units,
        internal_dispatch_billing_6m: centralWarehouseRaw.revenue_6m,
        internal_dispatch_units_6m: centralWarehouseRaw.units_sold_6m,
        top_available_stock: warehouseStockItems.slice(0, 50),
      }
    : null;

  const branchIndex = [
    ...branchList.map((b) => b.branch),
    ...(centralWarehouse ? [centralWarehouse.name] : []),
  ];
  const branchIdxMap = new Map(branchIndex.map((name, idx) => [name, idx]));

  // Fast-moving items (by 6m revenue and by unit velocity)
  const fastMovingByVelocity = [...productMap.values()]
    .filter((p) => p.sold_6m > 0)
    .sort((a, b) => b.sold_6m - a.sold_6m)
    .slice(0, 100)
    .map((p) => ({
      product: p.name,
      sku: p.sku,
      brand: p.brand,
      category: p.category,
      units_sold_6m: round2(p.sold_6m),
      revenue_6m: round2(p.revenue_6m),
      avg_daily_units: round2(p.sold_6m / totalPeriodDays),
      current_stock: round2(p.current_stock),
      days_of_cover: p.sold_6m > 0 ? round2(p.current_stock / (p.sold_6m / totalPeriodDays)) : 999,
      last_sale_date: p.last_sale_date || null,
    }));

  const fastMovingByRevenue = [...productMap.values()]
    .filter((p) => p.revenue_6m > 0)
    .sort((a, b) => b.revenue_6m - a.revenue_6m)
    .slice(0, 100)
    .map((p) => ({
      product: p.name,
      sku: p.sku,
      brand: p.brand,
      category: p.category,
      units_sold_6m: round2(p.sold_6m),
      revenue_6m: round2(p.revenue_6m),
      avg_daily_units: round2(p.sold_6m / totalPeriodDays),
      current_stock: round2(p.current_stock),
      last_sale_date: p.last_sale_date || null,
    }));

  // Clean product_catalog + parallel compact product_metrics
  const sortedProducts = [...productMap.values()].sort((a, b) => a.name.localeCompare(b.name));
  const productCatalog = [];
  const productMetrics = [];

  for (const p of sortedProducts) {
    productCatalog.push(p.name);

    let recent30dTotal = 0;
    const branchCompact = {};
    for (const [bName, pb] of p.branches.entries()) {
      const bIdx = branchIdxMap.get(bName);
      if (bIdx === undefined) continue;
      recent30dTotal += pb.recent30dSold;
      if (pb.sold > 0 || pb.stock > 0 || pb.recent30dSold > 0) {
        branchCompact[bIdx] = [
          round2(pb.sold),
          round2(pb.rev),
          round2(pb.recent30dSold),
          round2(pb.stock),
          round2(pb.stockCost),
        ];
      }
    }

    const avgSellingPrice = p.sold_6m > 0 ? round2(p.revenue_6m / p.sold_6m) : round2(p.mrp);
    // Compact tuple: [sku, brand, category, sold6m, rev6m, recent30dSold, stockQty, stockCost, avgPrice, lastSaleDate, branchCompact]
    productMetrics.push([
      p.sku,
      p.brand,
      p.category,
      round2(p.sold_6m),
      round2(p.revenue_6m),
      round2(recent30dTotal),
      round2(p.current_stock),
      round2(p.stock_value_cost),
      avgSellingPrice,
      p.last_sale_date || '',
      branchCompact,
    ]);
  }

  let totalRetailRev6m = 0;
  let totalRetailUnits6m = 0;
  let totalRetailTx6m = 0;
  let totalPhysicalStockUnits = 0;
  let totalPhysicalStockCost = 0;
  let totalPhysicalStockSale = 0;
  for (const b of branchList) {
    totalRetailRev6m += b.revenue_6m;
    totalRetailUnits6m += b.units_sold_6m;
    totalRetailTx6m += b.transactions_6m;
    totalPhysicalStockUnits += b.current_stock_units;
    totalPhysicalStockCost += b.stock_value_cost;
    totalPhysicalStockSale += b.stock_value_sale;
  }

  let totalDeadStockValueCost = 0;
  let totalDeadStockValueSale = 0;
  for (const d of allDeadStock) {
    totalDeadStockValueCost += d.locked_capital_cost;
    totalDeadStockValueSale += d.stock_value_sale;
  }

  const totalRowsParsed = fileSummaries.reduce((sum, f) => sum + f.data_rows, 0);

  const intelligence = {
    metadata: {
      generated_at: new Date().toISOString(),
      source: 'BillTime ERP (raw_data/)',
      files_parsed: fileSummaries,
      total_data_rows_parsed: totalRowsParsed,
      date_range: {
        start: minSaleDate,
        end: maxSaleDate,
        total_days: totalPeriodDays,
        recent_30d_cutoff: recentCutoffDate,
        purchase_start: minPurchaseDate,
        purchase_end: maxPurchaseDate,
      },
      data_hygiene: {
        excluded_non_physical_categories_for_stock: [...NON_PHYSICAL_CATEGORIES],
        excluded_erp_stock_anomalies_count: excludedAnomalies.length,
        excluded_erp_stock_anomalies: excludedAnomalies,
        central_warehouse_location: centralWarehouse?.name || 'Office',
      },
      parse_duration_ms: Date.now() - startTime,
    },
    overall_summary: {
      total_revenue_6m: round2(totalRetailRev6m),
      total_units_sold_6m: round2(totalRetailUnits6m),
      total_transactions_6m: totalRetailTx6m,
      avg_daily_revenue: round2(totalRetailRev6m / totalPeriodDays),
      avg_daily_units: round2(totalRetailUnits6m / totalPeriodDays),
      total_network_revenue_including_office_6m: round2(totalSellRev),
      total_purchases_6m_value: round2(totalPurchaseVal),
      total_purchases_6m_units: round2(totalPurchaseQty),
      total_physical_stock_units: round2(totalPhysicalStockUnits),
      total_physical_stock_value_cost: round2(totalPhysicalStockCost),
      total_physical_stock_value_sale: round2(totalPhysicalStockSale),
      active_branches_count: branchList.length,
      retail_branches_count: branchList.length,
      central_warehouse_count: centralWarehouse ? 1 : 0,
      unique_products_count: productCatalog.length,
      monthly_trend: [...monthlyStats.values()]
        .sort((a, b) => a.month.localeCompare(b.month))
        .map((m) => ({
          month: m.month,
          revenue: round2(m.revenue),
          units: round2(m.units),
          transactions: m.transactions,
        })),
    },
    branches: branchList,
    central_warehouse: centralWarehouse,
    fast_moving_items: {
      by_unit_velocity: fastMovingByVelocity,
      by_revenue: fastMovingByRevenue,
    },
    slow_moving_dead_stock: {
      summary: {
        total_dead_stock_entries: allDeadStock.length,
        total_locked_capital_cost: round2(totalDeadStockValueCost),
        total_locked_capital_sale: round2(totalDeadStockValueSale),
        criteria: 'Retail branches only (Office excluded): physical stock >= 2 units with 0 recent 30-day sales and either 0 6-month sales or >= 45 days since last sale with >= 60 days cover',
      },
      items: allDeadStock.slice(0, 500),
    },
    transfer_recommendations: {
      summary: {
        total_opportunities_found: transferCandidates.length,
        warehouse_replenishments_count: transferCandidates.filter((t) => t.is_warehouse_source).length,
        inter_branch_transfers_count: transferCandidates.filter((t) => !t.is_warehouse_source).length,
        total_transfer_value_top_400: round2(
          transferCandidates.slice(0, 400).reduce((s, t) => s + t.transfer_value_inr, 0)
        ),
        criteria: 'Prioritize pulling stock from Office Central Warehouse first (>= 2 units in Office) to fast-moving low-stock retail branches; otherwise move excess stagnant stock from a retail branch',
      },
      items: transferCandidates.slice(0, 400),
    },
    branch_index: branchIndex,
    product_catalog: productCatalog,
    product_metrics: productMetrics,
  };

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(intelligence));
  const stats = fs.statSync(OUTPUT_PATH);
  const sizeMb = (stats.size / (1024 * 1024)).toFixed(2);

  console.log('\n=== PARSE COMPLETE ===');
  console.log(`Output: ${OUTPUT_PATH} (${sizeMb} MB)`);
  console.log(`Total data rows parsed: ${totalRowsParsed.toLocaleString('en-IN')}`);
  console.log(`Date range: ${minSaleDate} to ${maxSaleDate} (${totalPeriodDays} days)`);
  console.log(`Retail Branches (${branchList.length}): ${branchList.map((b) => b.branch).join(', ')}`);
  console.log(`Central Warehouse: ${centralWarehouse ? `${centralWarehouse.name} (${centralWarehouse.current_stock_units.toLocaleString('en-IN')} stock units)` : 'None'}`);
  console.log(`Unique products in catalog: ${productCatalog.length.toLocaleString('en-IN')}`);
  console.log(`6-Month Retail Revenue: ₹${Math.round(totalRetailRev6m).toLocaleString('en-IN')} | Retail Units Sold: ${Math.round(totalRetailUnits6m).toLocaleString('en-IN')}`);
  console.log(`Retail Dead Stock Entries: ${allDeadStock.length.toLocaleString('en-IN')} | Retail Locked Capital: ₹${Math.round(totalDeadStockValueCost).toLocaleString('en-IN')}`);
  console.log(`Transfer Opportunities: ${transferCandidates.length.toLocaleString('en-IN')} (Office warehouse: ${transferCandidates.filter((t) => t.is_warehouse_source).length}, Inter-branch: ${transferCandidates.filter((t) => !t.is_warehouse_source).length})`);
  console.log(`Total duration: ${((Date.now() - startTime) / 1000).toFixed(2)}s`);
}

main().catch((err) => {
  console.error('Parser failed:', err);
  process.exit(1);
});
