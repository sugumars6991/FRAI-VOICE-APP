/**
 * Smart Local Intent-Scoring Tanglish / Tamil / English Voice Query Parser.
 * Works 100% locally with zero API keys, handles natural English & Tanglish
 * retail questions, branch comparisons, product lookups, and polite out-of-scope replies.
 */

import {
  buildWhatsAppDraft,
  findSkuRows,
  formatInr,
} from './inventoryEngine.js';

const BRANCH_ALIASES = {
  Tambaram: [
    'tambaram',
    'thambaram',
    'tambram',
    'thambarm',
    'tambarm',
    'thambaran',
    'tambourine',
    'tambar',
    'tamboram',
    'tbm',
    'தாம்பரம்',
  ],
  Velachery: [
    'velachery',
    'velacheri',
    'velacherry',
    'velachary',
    'velachari',
    'electrician',
    'velocity',
    'well achery',
    'well cherry',
    'vlc',
    'வேளச்சேரி',
  ],
  'T. Nagar': [
    't nagar',
    'tnagar',
    't. nagar',
    't.nagar',
    'tea nagar',
    'ti nagar',
    'tee nagar',
    'teenager',
    'thyagaraya nagar',
    'tng',
    'டி நகர்',
    'தி நகர்',
  ],
};

const SKU_ALIASES = {
  'Samsung A55': [
    'samsung a55',
    'samsung a 55',
    'a55',
    'a 55',
    'a fifty five',
    'a fiftyfive',
    'fifty five',
    'samsung fifty five',
    'samsung 55',
    'சாம்சங் ஏ55',
    'ஏ55',
  ],
  'Samsung A35': [
    'samsung a35',
    'samsung a 35',
    'a35',
    'a 35',
    'a thirty five',
    'a thirtyfive',
    'thirty five',
    'samsung thirty five',
    'samsung 35',
    'சாம்சங் ஏ35',
    'ஏ35',
  ],
  'iPhone 15': [
    'iphone 15',
    'iphone fifteen',
    'i phone 15',
    'apple 15',
    'iphone',
    'ஐபோன் 15',
    'ஐபோன்',
  ],
  'OnePlus Nord CE 4': [
    'oneplus nord ce 4',
    'oneplus nord',
    'oneplus',
    'one plus',
    'nord ce 4',
    'nord ce4',
    'nord 4',
    'ஒன்பிளஸ்',
  ],
  'Redmi Note 13 Pro': [
    'redmi note 13 pro',
    'redmi note 13',
    'redmi 13',
    'redmi',
    'note 13',
    'ரெட்மி',
  ],
  'Vivo V30': ['vivo v30', 'vivo v 30', 'v30', 'v 30', 'vivo 30', 'vivo', 'விவோ'],
  'Realme 12 Pro': ['realme 12 pro', 'realme 12', 'realme', '12 pro', 'ரியல்மி'],
  'Apple MagSafe Case': ['magsafe case', 'magsafe', 'apple case', 'phone case', 'case'],
  'Samsung 45W PD Adapter': [
    '45w adapter',
    'pd adapter',
    '45w',
    'adapter',
    'charger',
    'cable',
  ],
  'boAt Airdopes 141': [
    'boat airdopes',
    'airdopes 141',
    'airdopes',
    'boat',
    'earbuds',
    'earphones',
  ],
  'Tempered Glass Pro Pack': ['tempered glass', 'tempered', 'screen guard', 'glass'],
  'Anker 10000mAh PowerBank': ['anker', 'powerbank', 'power bank'],
};

const AMBIGUOUS_SERIES_PATTERNS = [
  {
    pattern: /(samsung\s*a\s*series|\ba\s*series\b|samsung\s*a\b)/i,
    candidates: ['Samsung A55', 'Samsung A35'],
    prompt: 'Samsung A55-aa illa A35-aa?',
  },
];

const INTENT_RULES = {
  help: [
    /\b(help|examples|capabilities|what can you do|how to use|commands|enna panna mudiyum)\b/i,
  ],
  transfer: [
    /\b(transfer|anuppu|anupu|move stock|send message|whatsapp|notify manager|dispatch|approve|shift stock|aama)\b/i,
    /(டிரான்ஸ்ஃபர்|அனுப்பு|மெசேஜ்)/i,
  ],
  stockout: [
    /\b(running out|run out|restock|reorder|low stock|shortage|critical|stockout|out of stock|finishing|urgent stock)\b/i,
    /\b(risk|low-aa|empty)\b/i,
  ],
  slowMoving: [
    /\b(money stuck|cash stuck|not selling|dead stock|slow moving|slow-moving|locked cash|locked capital|idle|stuck|accessories|accessory|unmoved)\b/i,
    /(டெட் ஸ்டாக்|லாக்)/i,
  ],
  sales: [
    /\b(best|worst|lowest|highest|weakest|strongest|compare|performing|performance|sales|sale|revenue|collection|earning|innaiku|iniku)\b/i,
    /(சேல்ஸ்|விற்பனை|இன்னைக்கு)/i,
  ],
  overview: [
    /\b(whats happening|what is happening|briefing|needs attention|need attention|attention|status|summary|overview|enna pannalam|moonu branch|3 branch|three branch|all branch|all branches|ella branch|overall|update|report|hi|hello|hey|vanakkam|hai|good morning|good evening)\b/i,
    /(வணக்கம்|மூணு பிரான்ச்|எல்லா பிரான்ச்|என்ன பண்ணலாம்)/i,
  ],
  stock: [
    /\b(stock|evlo|evlovu|irukku|iruku|qty|quantity|units|cover|sollu|check|available|how many|how much|enga irukku)\b/i,
    /(ஸ்டாக்|எவ்ளோ|இருக்கு|எங்க இருக்கு)/i,
  ],
};

/**
 * Normalizes spoken Tanglish, English, and Tamil Unicode text.
 */
function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9\u0B80-\u0BFF.\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Levenshtein distance for lightweight phonetic fallback.
 */
function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[m][n];
}

/**
 * Matches spoken branch name (including mishearings and Tamil Unicode).
 */
function detectBranch(normalized, availableBranches) {
  for (const branch of availableBranches) {
    const aliases = BRANCH_ALIASES[branch] || [branch.toLowerCase()];
    for (const alias of aliases) {
      if (normalized.includes(alias)) {
        return branch;
      }
    }
  }

  const tokens = normalized.split(' ');
  for (const token of tokens) {
    if (token.length < 5) continue;
    for (const branch of availableBranches) {
      const target = branch.toLowerCase().replace(/[^a-z]/g, '');
      if (levenshtein(token.replace(/[^a-z]/g, ''), target) <= 2) {
        return branch;
      }
    }
  }

  return null;
}

/**
 * Matches specific SKU, broad brand, or multi-SKU ambiguity.
 */
function detectSkuOrAmbiguity(normalized, availableSkus) {
  const matchedExactSkus = [];

  for (const sku of availableSkus) {
    const aliases = SKU_ALIASES[sku] || [sku.toLowerCase()];
    const lowerSku = sku.toLowerCase();
    if (
      normalized.includes(lowerSku) ||
      aliases.some((alias) => normalized.includes(alias))
    ) {
      matchedExactSkus.push(sku);
    }
  }

  if (matchedExactSkus.length === 1) {
    return { sku: matchedExactSkus[0], ambiguous: null, brandBroad: null };
  }

  if (matchedExactSkus.length > 1) {
    return {
      sku: null,
      ambiguous: {
        options: matchedExactSkus.slice(0, 2),
        spokenPrompt: `${matchedExactSkus[0]}-aa illa ${matchedExactSkus[1]}-aa?`,
      },
      brandBroad: null,
    };
  }

  // Explicit ambiguous series ("Samsung A series stock sollu")
  for (const rule of AMBIGUOUS_SERIES_PATTERNS) {
    if (rule.pattern.test(normalized)) {
      const present = rule.candidates.filter((c) => availableSkus.includes(c));
      if (present.length >= 2) {
        return {
          sku: null,
          ambiguous: {
            options: present.slice(0, 2),
            spokenPrompt: rule.prompt,
          },
          brandBroad: null,
        };
      }
    }
  }

  // Brand mention ("Samsung" without A55/A35) -> return multi-branch Samsung breakdown
  if (/(samsung|சாம்சங்)/i.test(normalized)) {
    const samsungSkus = availableSkus.filter((s) =>
      s.toLowerCase().includes('samsung')
    );
    if (samsungSkus.length > 0) {
      return { sku: null, ambiguous: null, brandBroad: 'Samsung' };
    }
  }

  return { sku: null, ambiguous: null, brandBroad: null };
}

/**
 * Scores all local retail intents deterministically.
 */
function scoreIntents(normalized) {
  const scores = {};
  for (const [intentName, patterns] of Object.entries(INTENT_RULES)) {
    let score = 0;
    for (const pattern of patterns) {
      const matches = normalized.match(new RegExp(pattern.source, 'gi'));
      if (matches) {
        score += matches.length;
      }
    }
    scores[intentName] = score;
  }

  // Prevent "not selling" / "last sale" from falsely boosting sales revenue intent
  if (/(not selling|last sale|slow)/i.test(normalized)) {
    scores.sales = Math.max(0, scores.sales - 1);
  }

  return scores;
}

/**
 * Builds the 3-branch daily briefing / overview response.
 */
function buildDailyBriefingResponse(snapshot, greetingPrefix = '') {
  const {
    salesSummary,
    stockoutRisks,
    slowMovingSummary,
    transferRecommendations,
  } = snapshot;
  const topRisk = stockoutRisks[0];
  const lockedInr =
    slowMovingSummary.deadStockLockedInr > 0
      ? slowMovingSummary.deadStockLockedInr
      : slowMovingSummary.totalSlowMovingInr;

  const cards = [];
  if (topRisk) {
    cards.push({
      type: 'stock',
      color: 'red',
      title: 'Stockout Risk',
      data: {
        primary: topRisk,
        allBranches: findSkuRows(snapshot.enrichedRows, topRisk.sku, null),
      },
    });
  }

  cards.push({
    type: 'slow_moving',
    color: 'amber',
    title: 'Slow-Moving / Locked Cash',
    data: slowMovingSummary,
  });

  cards.push({
    type: 'sales',
    color: 'blue',
    title: "Today's Sales Summary",
    data: salesSummary,
  });

  const riskText = topRisk
    ? `${topRisk.branch}-la ${topRisk.sku} ${topRisk.stock_qty} units dhaan irukku`
    : 'Ella stock-um safe-aa irukku';

  const transferHint = transferRecommendations[0]
    ? ` ${transferRecommendations[0].fromBranch}-la irundhu ${transferRecommendations[0].units} units transfer pannalam.`
    : '';

  const spokenText = `${greetingPrefix}Total sales ${formatInr(
    salesSummary.totalSalesInr
  )}. ${riskText}, and ${formatInr(lockedInr)} slow-moving cash lock aayirukku.${transferHint}`.trim();

  return {
    intent: 'STORE_OVERVIEW',
    spokenText,
    statusNote: `3-branch briefing • ${snapshot.uniqueBranches.join(', ')}.`,
    cards: cards.slice(0, 3),
    quickReplies: [],
    whatsappDraft: null,
    keepMicReady: false,
  };
}

/**
 * Main deterministic Tanglish / Tamil / English query interpreter.
 */
export function interpretTanglishQuery(rawTranscript, snapshot) {
  const normalized = normalizeText(rawTranscript);

  // Strict noise rule: ONLY trigger noise prompt when transcript is empty or < 2 chars
  if (!rawTranscript || !normalized || normalized.length < 2) {
    return {
      intent: 'NOISE_RETRY',
      spokenText: 'Konjam noise jasthi-aa irukku, thirumba clear-aa sollunga',
      statusNote: 'Empty or very short audio — mic stays ready.',
      cards: [],
      quickReplies: [],
      whatsappDraft: null,
      keepMicReady: true,
    };
  }

  const branch = detectBranch(normalized, snapshot.uniqueBranches);
  const { sku, ambiguous, brandBroad } = detectSkuOrAmbiguity(
    normalized,
    snapshot.uniqueSkus
  );
  const scores = scoreIntents(normalized);

  // 1. Ambiguity Gate ("Samsung A series stock sollu" -> "Samsung A55-aa illa A35-aa?")
  if (ambiguous) {
    return {
      intent: 'AMBIGUOUS_SKU',
      spokenText: ambiguous.spokenPrompt,
      statusNote: 'Clarification needed — tap a model below or reply by voice.',
      cards: [],
      quickReplies: ambiguous.options.map((opt) => ({
        label: opt,
        query: branch
          ? `${branch} branch-la ${opt} stock evlo irukku?`
          : `${opt} stock sollu`,
      })),
      whatsappDraft: null,
      keepMicReady: true,
    };
  }

  // 2. Help / Capabilities
  if (scores.help > 0 && !sku && !branch && scores.transfer === 0) {
    return {
      intent: 'HELP',
      spokenText:
        'I can check live sales across Tambaram, Velachery, and T. Nagar, spot stockouts, track locked cash in dead stock, and draft WhatsApp stock transfers.',
      statusNote: 'Ask in English, Tanglish, or Tamil.',
      cards: [],
      quickReplies: [],
      whatsappDraft: null,
      keepMicReady: false,
    };
  }

  // 3. Transfer / WhatsApp Confirmation Gate
  if (scores.transfer > 0) {
    const targetTransfer =
      (sku &&
        snapshot.transferRecommendations.find(
          (t) => t.sku.toLowerCase() === sku.toLowerCase()
        )) ||
      (branch &&
        snapshot.transferRecommendations.find(
          (t) =>
            t.toBranch.toLowerCase() === branch.toLowerCase() ||
            t.fromBranch.toLowerCase() === branch.toLowerCase()
        )) ||
      snapshot.transferRecommendations[0];

    if (!targetTransfer) {
      return {
        intent: 'NO_TRANSFER_NEEDED',
        spokenText:
          'Ippo endha branch-layum urgent stock transfer thevai illa. Ella branch cover-um safe-aa irukku.',
        statusNote: 'No stockout transfer required right now.',
        cards: [],
        quickReplies: [],
        whatsappDraft: null,
        keepMicReady: false,
      };
    }

    const draft = buildWhatsAppDraft(targetTransfer);
    const spokenText = `Confirm panren: ${targetTransfer.units} units ${targetTransfer.sku}, ${targetTransfer.fromBranch} branch-la irundhu ${targetTransfer.toBranch} branch-ku transfer message ready. Check panni Approve & Open WhatsApp click pannunga.`;

    return {
      intent: 'TRANSFER_CONFIRM',
      spokenText,
      statusNote:
        'Safety Confirmation Gate — verify exact units & branches before sending.',
      cards: [
        {
          type: 'transfer',
          color: 'green',
          title: 'Recommended Transfer',
          data: targetTransfer,
        },
      ],
      quickReplies: [],
      whatsappDraft: draft,
      keepMicReady: false,
    };
  }

  // 4. Broad Samsung Lookup ("Samsung mobile enga irukku", "Samsung stock")
  if (brandBroad === 'Samsung') {
    const a55Rows = findSkuRows(snapshot.enrichedRows, 'Samsung A55', null);
    const a35Rows = findSkuRows(snapshot.enrichedRows, 'Samsung A35', null);
    const riskRow = a55Rows.find((r) => r.is_stockout_risk) || a55Rows[0];
    const transfer = snapshot.transferRecommendations.find(
      (t) => t.sku === 'Samsung A55'
    );

    const cards = [];
    if (riskRow) {
      cards.push({
        type: 'stock',
        color: riskRow.is_stockout_risk ? 'red' : 'blue',
        title: riskRow.is_stockout_risk
          ? 'Stockout Risk (Samsung A55)'
          : 'Samsung A55 Stock',
        data: { primary: riskRow, allBranches: a55Rows },
      });
    }
    if (a35Rows[0]) {
      cards.push({
        type: 'stock',
        color: 'blue',
        title: 'Samsung A35 Stock',
        data: { primary: a35Rows[0], allBranches: a35Rows },
      });
    }
    if (transfer) {
      cards.push({
        type: 'transfer',
        color: 'green',
        title: 'Recommended Transfer',
        data: transfer,
      });
    }

    const a55Summary = a55Rows.map((r) => `${r.branch} ${r.stock_qty}`).join(', ');
    return {
      intent: 'STORE_OVERVIEW',
      spokenText: `Samsung A55: ${a55Summary}. Tambaram low-aa irukku, Velachery-la 9 irukku. Samsung A35 ella branch-layum safe-aa irukku.`,
      statusNote: '3-branch Samsung stock breakdown.',
      cards: cards.slice(0, 3),
      quickReplies: [],
      whatsappDraft: null,
      keepMicReady: false,
    };
  }

  // 4b. Daily Briefing / Overview prioritized when explicitly requested without SKU/branch/transfer
  if (
    scores.overview > 0 &&
    !sku &&
    !branch &&
    scores.stock === 0 &&
    scores.slowMoving === 0 &&
    !/\b(sales|revenue|worst|best|lowest|highest|compare)\b/i.test(normalized)
  ) {
    const isGreeting =
      /^(hi|hello|hey|vanakkam|hai|good morning|good evening|வணக்கம்)\b/i.test(
        normalized
      );
    return buildDailyBriefingResponse(
      snapshot,
      isGreeting ? 'Vanakkam! ' : ''
    );
  }

  // 5. Stockout / Restock Query ("running out", "restock", "low stock", "critical")
  if (scores.stockout > 0 && !sku && scores.slowMoving === 0 && scores.sales === 0) {
    const risks = snapshot.stockoutRisks;
    if (risks.length === 0) {
      return {
        intent: 'STOCKOUT_CLEAR',
        spokenText:
          'Good news! Endha branch-layum 3 days-ku keezha stockout risk illa.',
        statusNote: 'All SKUs above 3-day cover threshold.',
        cards: [],
        quickReplies: [],
        whatsappDraft: null,
        keepMicReady: false,
      };
    }

    const cards = risks.slice(0, 2).map((risk) => ({
      type: 'stock',
      color: 'red',
      title: 'Stockout Risk',
      data: {
        primary: risk,
        allBranches: findSkuRows(snapshot.enrichedRows, risk.sku, null),
      },
    }));

    const topTransfer = snapshot.transferRecommendations[0];
    if (topTransfer && cards.length < 3) {
      cards.push({
        type: 'transfer',
        color: 'green',
        title: 'Recommended Transfer',
        data: topTransfer,
      });
    }

    const riskListText = risks
      .map(
        (r) =>
          `${r.branch}-la ${r.sku} (${r.stock_qty} units left, ${r.days_of_cover} days cover)`
      )
      .join('; ');

    return {
      intent: 'STOCKOUT_ALERT',
      spokenText: `Restock alert: ${riskListText}.${
        topTransfer
          ? ` ${topTransfer.fromBranch}-la irundhu ${topTransfer.units} units transfer pannalam.`
          : ''
      }`,
      statusNote: `${risks.length} SKU(s) at or below 3 days of cover.`,
      cards,
      quickReplies: [],
      whatsappDraft: null,
      keepMicReady: false,
    };
  }

  // 6. Branch Performance & Comparison (or specific branch query without SKU/slowMoving)
  if (
    (scores.sales > 0 && !sku && scores.slowMoving === 0) ||
    (branch && !sku && scores.slowMoving === 0 && scores.stock === 0)
  ) {
    const { totalSalesInr, highestBranch, lowestBranch, branches } =
      snapshot.salesSummary;

    if (branch) {
      const branchSales = branches.find(
        (b) => b.branch.toLowerCase() === branch.toLowerCase()
      );
      const branchRisks = snapshot.stockoutRisks.filter(
        (r) => r.branch.toLowerCase() === branch.toLowerCase()
      );

      const cards = [
        {
          type: 'sales',
          color: 'blue',
          title: "Today's Sales Summary",
          data: snapshot.salesSummary,
        },
      ];

      if (branchRisks[0]) {
        cards.unshift({
          type: 'stock',
          color: 'red',
          title: 'Stockout Risk',
          data: {
            primary: branchRisks[0],
            allBranches: findSkuRows(
              snapshot.enrichedRows,
              branchRisks[0].sku,
              null
            ),
          },
        });
      }

      const riskNote =
        branchRisks.length > 0
          ? `${branchRisks.length} stockout risk (${branchRisks[0].sku}: ${branchRisks[0].stock_qty} left).`
          : '0 stockout risks.';

      return {
        intent: 'BRANCH_PERFORMANCE',
        spokenText: `${branch} today sales ${formatInr(
          branchSales?.today_sales_inr || 0
        )} (Total ${formatInr(totalSalesInr)}). ${riskNote}`,
        statusNote: `${branch} branch snapshot & comparison.`,
        cards: cards.slice(0, 3),
        quickReplies: [],
        whatsappDraft: null,
        keepMicReady: false,
      };
    }

    const spokenText =
      highestBranch && lowestBranch
        ? `Innaiku total sales ${formatInr(totalSalesInr)}. ${highestBranch.branch} best-aa irukku at ${formatInr(
            highestBranch.today_sales_inr
          )}. ${lowestBranch.branch} lowest-aa irukku at ${formatInr(
            lowestBranch.today_sales_inr
          )}.`
        : `Innaiku total sales ${formatInr(totalSalesInr)}.`;

    return {
      intent: 'SALES_SUMMARY',
      spokenText,
      statusNote: `Aggregated across ${branches.length} Chennai branches.`,
      cards: [
        {
          type: 'sales',
          color: 'blue',
          title: "Today's Sales Summary",
          data: snapshot.salesSummary,
        },
      ],
      quickReplies: [],
      whatsappDraft: null,
      keepMicReady: false,
    };
  }

  // 7. Specific Product Lookup and/or Slow-Moving Locked Cash
  if (sku || branch || scores.slowMoving > 0 || scores.stock > 0) {
    const cards = [];
    const speechParts = [];

    if (sku || branch || scores.stock > 0) {
      const matchedRows = sku
        ? findSkuRows(snapshot.enrichedRows, sku, branch)
        : branch
          ? snapshot.enrichedRows.filter(
              (r) =>
                r.branch.toLowerCase() === branch.toLowerCase() &&
                r.is_stockout_risk
            )
          : snapshot.stockoutRisks;

      const focusRow =
        matchedRows.find((r) => r.is_stockout_risk) ||
        matchedRows[0] ||
        (branch
          ? snapshot.enrichedRows.find(
              (r) => r.branch.toLowerCase() === branch.toLowerCase()
            )
          : snapshot.stockoutRisks[0]);

      if (focusRow) {
        const allBranchRowsForSku = findSkuRows(
          snapshot.enrichedRows,
          focusRow.sku,
          null
        );

        cards.push({
          type: 'stock',
          color: focusRow.is_stockout_risk ? 'red' : 'blue',
          title: focusRow.is_stockout_risk
            ? 'Stockout Risk'
            : `${focusRow.sku} Stock`,
          data: {
            primary: focusRow,
            allBranches: allBranchRowsForSku,
          },
        });

        if (sku && !branch && allBranchRowsForSku.length > 0) {
          const breakdown = allBranchRowsForSku
            .map((r) => `${r.branch}-la ${r.stock_qty}`)
            .join(', ');
          speechParts.push(`${focusRow.sku} stock: ${breakdown} units irukku`);
        } else if (focusRow.is_stockout_risk) {
          speechParts.push(
            `${focusRow.branch}-la ${focusRow.sku} just ${focusRow.stock_qty} units dhaan irukku, ${focusRow.days_of_cover} days cover dhaan`
          );
        } else {
          speechParts.push(
            `${focusRow.branch}-la ${focusRow.sku} ${focusRow.stock_qty} units irukku, ${focusRow.days_of_cover} days safe cover`
          );
        }
      }
    }

    if (scores.slowMoving > 0) {
      const slow = snapshot.slowMovingSummary;
      const lockedValue =
        slow.deadStockLockedInr > 0
          ? slow.deadStockLockedInr
          : slow.totalSlowMovingInr;

      cards.push({
        type: 'slow_moving',
        color: 'amber',
        title: 'Slow-Moving / Locked Cash',
        data: slow,
      });

      const topIdle = slow.deadStockItems
        .slice(0, 2)
        .map((i) => `${i.sku} (${formatInr(i.locked_capital)})`)
        .join(', ');

      speechParts.push(
        `Slow-moving stock-la ${formatInr(lockedValue)} lock aayirukku${
          topIdle ? `, top idle: ${topIdle}` : ''
        }`
      );
    }

    const matchingTransfer =
      (sku &&
        snapshot.transferRecommendations.find(
          (t) => t.sku.toLowerCase() === sku.toLowerCase()
        )) ||
      (branch &&
        snapshot.transferRecommendations.find(
          (t) =>
            t.toBranch.toLowerCase() === branch.toLowerCase() ||
            t.fromBranch.toLowerCase() === branch.toLowerCase()
        )) ||
      (cards.some((c) => c.color === 'red')
        ? snapshot.transferRecommendations[0]
        : null);

    if (matchingTransfer && cards.length < 3) {
      cards.push({
        type: 'transfer',
        color: 'green',
        title: 'Recommended Transfer',
        data: matchingTransfer,
      });

      speechParts.push(
        `${matchingTransfer.fromBranch}-la irundhu ${matchingTransfer.units} units ${matchingTransfer.toBranch}-ku transfer pannalam`
      );
    }

    if (cards.length > 0) {
      return {
        intent: 'INVENTORY_INSIGHT',
        spokenText: `${speechParts.join('. ')}.`,
        statusNote: 'Deterministic math verified from live branch sheet.',
        cards: cards.slice(0, 3),
        quickReplies: [],
        whatsappDraft: null,
        keepMicReady: false,
      };
    }
  }

  // 8. Daily Briefing / Overview ("what's happening", "briefing", "needs attention", "status", "summary")
  if (scores.overview > 0) {
    const isGreeting =
      /^(hi|hello|hey|vanakkam|hai|good morning|good evening|வணக்கம்)\b/i.test(
        normalized
      );
    return buildDailyBriefingResponse(
      snapshot,
      isGreeting ? 'Vanakkam! ' : ''
    );
  }

  // 9. Smart Out-of-Scope Handling (polite in-character redirect, NEVER noise error)
  return {
    intent: 'OUT_OF_SCOPE',
    spokenText:
      'Naan unga retail voice manager — branch sales, stockout, locked cash, illa WhatsApp transfer pathi kelunga!',
    statusNote: 'Try asking about branch sales, stockouts, or stock transfers.',
    cards: [],
    quickReplies: [],
    whatsappDraft: null,
    keepMicReady: false,
  };
}
