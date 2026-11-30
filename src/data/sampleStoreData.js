/**
 * Pre-loaded Chennai multi-branch mobile & accessory retail store dataset
 * plus deterministic CSV parser for custom owner uploads.
 */

export const BRANCHES = ['Tambaram', 'Velachery', 'T. Nagar'];

export const BRANCH_META = {
  Tambaram: {
    name: 'Tambaram',
    manager: 'Karthik',
    code: 'TBM',
  },
  Velachery: {
    name: 'Velachery',
    manager: 'Senthil',
    code: 'VLC',
  },
  'T. Nagar': {
    name: 'T. Nagar',
    manager: 'Aravind',
    code: 'TNG',
  },
};

export const REQUIRED_CSV_COLUMNS = [
  'branch',
  'sku',
  'stock_qty',
  'avg_daily_sales',
  'unit_cost',
  'selling_price',
  'days_since_last_sale',
  'today_sales_inr',
];

/**
 * 3 Chennai branches across 12 mobile & accessory SKUs.
 * - Samsung A55 at Tambaram: stock_qty=2, avg_daily_sales=0.7 (2.9 days cover -> Stockout Risk <= 3)
 * - Samsung A55 at Velachery: stock_qty=9, avg_daily_sales=0.2 (45.0 days cover -> Slow-moving surplus)
 * - 5 Slow-moving accessories (days_since_last_sale >= 14) totaling exactly ₹18,500 locked capital
 * - Today's branch sales: T. Nagar ₹1,80,000 | Velachery ₹1,33,000 | Tambaram ₹72,000 (Total ₹3,85,000)
 */
export const SAMPLE_STORE_DATA = [
  // 1. Samsung A55 (Flagship Stockout + Surplus Transfer Pair)
  {
    branch: 'Tambaram',
    sku: 'Samsung A55',
    stock_qty: 2,
    avg_daily_sales: 0.7,
    unit_cost: 32000,
    selling_price: 38999,
    days_since_last_sale: 1,
    today_sales_inr: 72000,
  },
  {
    branch: 'Velachery',
    sku: 'Samsung A55',
    stock_qty: 9,
    avg_daily_sales: 0.2,
    unit_cost: 32000,
    selling_price: 38999,
    days_since_last_sale: 6,
    today_sales_inr: 133000,
  },
  {
    branch: 'T. Nagar',
    sku: 'Samsung A55',
    stock_qty: 6,
    avg_daily_sales: 0.8,
    unit_cost: 32000,
    selling_price: 38999,
    days_since_last_sale: 0,
    today_sales_inr: 180000,
  },

  // 2. Samsung A35 (Pairs with Samsung A55 for "Samsung A series" ambiguity demo)
  {
    branch: 'Tambaram',
    sku: 'Samsung A35',
    stock_qty: 5,
    avg_daily_sales: 0.5,
    unit_cost: 24000,
    selling_price: 29999,
    days_since_last_sale: 1,
    today_sales_inr: 72000,
  },
  {
    branch: 'Velachery',
    sku: 'Samsung A35',
    stock_qty: 4,
    avg_daily_sales: 0.4,
    unit_cost: 24000,
    selling_price: 29999,
    days_since_last_sale: 2,
    today_sales_inr: 133000,
  },
  {
    branch: 'T. Nagar',
    sku: 'Samsung A35',
    stock_qty: 7,
    avg_daily_sales: 0.6,
    unit_cost: 24000,
    selling_price: 29999,
    days_since_last_sale: 1,
    today_sales_inr: 180000,
  },

  // 3. iPhone 15
  {
    branch: 'T. Nagar',
    sku: 'iPhone 15',
    stock_qty: 5,
    avg_daily_sales: 0.7,
    unit_cost: 62000,
    selling_price: 69900,
    days_since_last_sale: 0,
    today_sales_inr: 180000,
  },
  {
    branch: 'Velachery',
    sku: 'iPhone 15',
    stock_qty: 3,
    avg_daily_sales: 0.4,
    unit_cost: 62000,
    selling_price: 69900,
    days_since_last_sale: 1,
    today_sales_inr: 133000,
  },

  // 4. OnePlus Nord CE 4
  {
    branch: 'Tambaram',
    sku: 'OnePlus Nord CE 4',
    stock_qty: 4,
    avg_daily_sales: 0.5,
    unit_cost: 21000,
    selling_price: 24999,
    days_since_last_sale: 2,
    today_sales_inr: 72000,
  },
  {
    branch: 'T. Nagar',
    sku: 'OnePlus Nord CE 4',
    stock_qty: 6,
    avg_daily_sales: 0.7,
    unit_cost: 21000,
    selling_price: 24999,
    days_since_last_sale: 0,
    today_sales_inr: 180000,
  },

  // 5. Redmi Note 13 Pro
  {
    branch: 'Tambaram',
    sku: 'Redmi Note 13 Pro',
    stock_qty: 6,
    avg_daily_sales: 0.6,
    unit_cost: 20000,
    selling_price: 24999,
    days_since_last_sale: 1,
    today_sales_inr: 72000,
  },
  {
    branch: 'Velachery',
    sku: 'Redmi Note 13 Pro',
    stock_qty: 5,
    avg_daily_sales: 0.5,
    unit_cost: 20000,
    selling_price: 24999,
    days_since_last_sale: 2,
    today_sales_inr: 133000,
  },

  // 6. Vivo V30
  {
    branch: 'Velachery',
    sku: 'Vivo V30',
    stock_qty: 4,
    avg_daily_sales: 0.4,
    unit_cost: 28000,
    selling_price: 33999,
    days_since_last_sale: 2,
    today_sales_inr: 133000,
  },
  {
    branch: 'T. Nagar',
    sku: 'Vivo V30',
    stock_qty: 5,
    avg_daily_sales: 0.5,
    unit_cost: 28000,
    selling_price: 33999,
    days_since_last_sale: 1,
    today_sales_inr: 180000,
  },

  // 7. Realme 12 Pro
  {
    branch: 'Tambaram',
    sku: 'Realme 12 Pro',
    stock_qty: 3,
    avg_daily_sales: 0.4,
    unit_cost: 21500,
    selling_price: 25999,
    days_since_last_sale: 1,
    today_sales_inr: 72000,
  },
  {
    branch: 'T. Nagar',
    sku: 'Realme 12 Pro',
    stock_qty: 4,
    avg_daily_sales: 0.4,
    unit_cost: 21500,
    selling_price: 25999,
    days_since_last_sale: 2,
    today_sales_inr: 180000,
  },

  // 8-12. Slow-Moving Accessories (days_since_last_sale >= 14) -> Total Locked Capital = ₹18,500
  // 8. Apple MagSafe Case (10 * 450 = ₹4,500)
  {
    branch: 'Tambaram',
    sku: 'Apple MagSafe Case',
    stock_qty: 10,
    avg_daily_sales: 0.2,
    unit_cost: 450,
    selling_price: 1299,
    days_since_last_sale: 18,
    today_sales_inr: 72000,
  },
  // 9. Samsung 45W PD Adapter (8 * 650 = ₹5,200)
  {
    branch: 'Velachery',
    sku: 'Samsung 45W PD Adapter',
    stock_qty: 8,
    avg_daily_sales: 0.2,
    unit_cost: 650,
    selling_price: 1999,
    days_since_last_sale: 16,
    today_sales_inr: 133000,
  },
  // 10. boAt Airdopes 141 (6 * 600 = ₹3,600)
  {
    branch: 'T. Nagar',
    sku: 'boAt Airdopes 141',
    stock_qty: 6,
    avg_daily_sales: 0.15,
    unit_cost: 600,
    selling_price: 1299,
    days_since_last_sale: 15,
    today_sales_inr: 180000,
  },
  // 11. Tempered Glass Pro Pack (20 * 120 = ₹2,400)
  {
    branch: 'Tambaram',
    sku: 'Tempered Glass Pro Pack',
    stock_qty: 20,
    avg_daily_sales: 0.5,
    unit_cost: 120,
    selling_price: 399,
    days_since_last_sale: 21,
    today_sales_inr: 72000,
  },
  // 12. Anker 10000mAh PowerBank (4 * 700 = ₹2,800)
  {
    branch: 'Velachery',
    sku: 'Anker 10000mAh PowerBank',
    stock_qty: 4,
    avg_daily_sales: 0.1,
    unit_cost: 700,
    selling_price: 1499,
    days_since_last_sale: 19,
    today_sales_inr: 133000,
  },
];

/**
 * Splits a single CSV line handling quoted values cleanly.
 */
function splitCsvLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

/**
 * Parses uploaded CSV text into validated inventory rows.
 * Returns { rows, error, branchCount, skuCount }.
 */
export function parseStoreCsv(csvText) {
  if (!csvText || typeof csvText !== 'string') {
    return { rows: null, error: 'CSV file is empty.' };
  }

  const lines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return { rows: null, error: 'CSV must include a header row and at least one data row.' };
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase().replace(/\s+/g, '_'));
  const missing = REQUIRED_CSV_COLUMNS.filter((col) => !headers.includes(col));

  if (missing.length > 0) {
    return {
      rows: null,
      error: `Missing required columns: ${missing.join(', ')}`,
    };
  }

  const colIndex = {};
  headers.forEach((h, idx) => {
    colIndex[h] = idx;
  });

  const rows = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cells = splitCsvLine(lines[i]);
    if (cells.length < REQUIRED_CSV_COLUMNS.length) continue;

    const branch = cells[colIndex.branch];
    const sku = cells[colIndex.sku];
    if (!branch || !sku) continue;

    const stock_qty = Number(cells[colIndex.stock_qty]);
    const avg_daily_sales = Number(cells[colIndex.avg_daily_sales]);
    const unit_cost = Number(cells[colIndex.unit_cost]);
    const selling_price = Number(cells[colIndex.selling_price]);
    const days_since_last_sale = Number(cells[colIndex.days_since_last_sale]);
    const today_sales_inr = Number(cells[colIndex.today_sales_inr]);

    if (
      [stock_qty, avg_daily_sales, unit_cost, selling_price, days_since_last_sale, today_sales_inr].some(
        (n) => Number.isNaN(n) || n < 0
      )
    ) {
      return {
        rows: null,
        error: `Invalid numeric value on CSV row ${i + 1} (${sku}).`,
      };
    }

    rows.push({
      branch,
      sku,
      stock_qty,
      avg_daily_sales,
      unit_cost,
      selling_price,
      days_since_last_sale,
      today_sales_inr,
    });
  }

  if (rows.length === 0) {
    return { rows: null, error: 'No valid rows found in the uploaded CSV.' };
  }

  const branchCount = new Set(rows.map((r) => r.branch)).size;
  const skuCount = new Set(rows.map((r) => r.sku)).size;

  return { rows, error: null, branchCount, skuCount };
}

/**
 * Serializes store rows to a standard CSV string for download/editing.
 */
export function generateStoreCsv(rows = SAMPLE_STORE_DATA) {
  const header = REQUIRED_CSV_COLUMNS.join(',');
  const body = rows.map((row) =>
    REQUIRED_CSV_COLUMNS.map((col) => {
      const val = row[col] ?? '';
      const str = String(val);
      return str.includes(',') || str.includes('"')
        ? `"${str.replace(/"/g, '""')}"`
        : str;
    }).join(',')
  );
  return [header, ...body].join('\n');
}
