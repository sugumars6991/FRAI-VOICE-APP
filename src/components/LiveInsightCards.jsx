import React from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  BarChart3,
  Check,
  CheckCircle2,
  PackageSearch,
  Sparkles,
  TrendingUp,
} from 'lucide-react';

function formatInr(val) {
  return `₹${Math.round(Number(val) || 0).toLocaleString('en-IN')}`;
}

function getNumericMetric(numVal, formattedStr) {
  const n = Number(numVal);
  if (Number.isFinite(n) && n > 0) return n;
  const parsed = Number.parseFloat(String(formattedStr || '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

function calcBarPct(value, maxValue) {
  if (!maxValue || maxValue <= 0) return 0;
  return Math.max(4, Math.min(100, Math.round((value / maxValue) * 100)));
}

function BranchOverviewCard({ card }) {
  const { overall_summary, branches } = card.data;
  const topBranches = (branches || []).slice(0, 6);
  const maxRev = topBranches[0]?.revenue_6m || 1;

  return (
    <article className="cmd-card cmd-card-blue">
      <div className="cmd-card-head">
        <span className="cmd-badge cmd-badge-blue">
          <TrendingUp size={13} />
          <span>{card.title}</span>
        </span>
        <span className="cmd-meta-pill">{card.subtitle}</span>
      </div>

      <div className="cmd-kpi-strip">
        <div className="cmd-kpi-box">
          <span className="cmd-kpi-label">6M Revenue</span>
          <strong className="cmd-kpi-value">{overall_summary?.total_revenue_6m_formatted}</strong>
        </div>
        <div className="cmd-kpi-box">
          <span className="cmd-kpi-label">Units Sold</span>
          <strong className="cmd-kpi-value">
            {(overall_summary?.total_units_sold_6m || 0).toLocaleString('en-IN')}
          </strong>
        </div>
        <div className="cmd-kpi-box">
          <span className="cmd-kpi-label">Daily Velocity</span>
          <strong className="cmd-kpi-value">{overall_summary?.avg_daily_revenue_formatted}/d</strong>
        </div>
      </div>

      <div className="cmd-bars-list">
        {topBranches.map((b) => {
          const pct = Math.max(8, Math.round((b.revenue_6m / maxRev) * 100));
          return (
            <div key={b.branch} className="cmd-bar-row">
              <div className="cmd-bar-top">
                <span className="cmd-bar-name">
                  #{b.rank} {b.branch}
                </span>
                <span className="cmd-bar-val">
                  {b.revenue_6m_formatted} • {b.units_sold_6m.toLocaleString('en-IN')}u
                </span>
              </div>
              <div className="cmd-bar-track">
                <div className="cmd-bar-fill cmd-fill-blue" style={{ width: `${pct}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </article>
  );
}

function BranchDetailCard({ card }) {
  const b = card.data;

  return (
    <article className="cmd-card cmd-card-blue">
      <div className="cmd-card-head">
        <span className="cmd-badge cmd-badge-blue">
          <BarChart3 size={13} />
          <span>{card.title}</span>
        </span>
        <span className="cmd-meta-pill">{card.subtitle}</span>
      </div>

      <div className="cmd-kpi-strip">
        <div className="cmd-kpi-box">
          <span className="cmd-kpi-label">6M Revenue</span>
          <strong className="cmd-kpi-value">{b.revenue_6m_formatted}</strong>
        </div>
        <div className="cmd-kpi-box">
          <span className="cmd-kpi-label">Daily Avg</span>
          <strong className="cmd-kpi-value">{b.avg_daily_revenue_formatted}</strong>
        </div>
        <div className="cmd-kpi-box">
          <span className="cmd-kpi-label">Dead Cash</span>
          <strong className="cmd-kpi-value cmd-text-amber">{b.dead_stock_value_formatted}</strong>
        </div>
      </div>

      <div className="cmd-chip-row">
        <span className="cmd-mini-chip">
          Units Sold (6M): {(b.units_sold_6m || 0).toLocaleString('en-IN')}
        </span>
        <span className="cmd-mini-chip">
          Recent 30d: {formatInr(b.recent_30d_revenue)} ({b.recent_30d_units}u)
        </span>
        <span className="cmd-mini-chip">
          Stock Cost: {b.stock_value_cost_formatted}
        </span>
      </div>

      {Array.isArray(b.top_products) && b.top_products.length > 0 && (() => {
        const topProds = b.top_products.slice(0, 3);
        const maxProdRev = Math.max(
          ...topProds.map((p) => getNumericMetric(p.revenue_6m)),
          1
        );
        return (
          <div className="cmd-sublist">
            <span className="cmd-sublist-title">Top Selling Products</span>
            {topProds.map((p) => {
              const pct = calcBarPct(getNumericMetric(p.revenue_6m), maxProdRev);
              return (
                <div key={p.product} className="cmd-sublist-row cmd-sublist-row-bar">
                  <span className="cmd-truncate">{p.product}</span>
                  <div className="cmd-inline-bar-track" aria-hidden="true">
                    <div className="cmd-inline-bar-fill" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="cmd-mono">{formatInr(p.revenue_6m)} ({p.units_sold_6m}u)</span>
                </div>
              );
            })}
          </div>
        );
      })()}
    </article>
  );
}

function DeadStockCard({ card }) {
  const d = card.data;
  const topBranches = (d.branches_ranked_by_dead_cash || []).slice(0, 4);
  const maxBranchDeadCash = Math.max(
    ...topBranches.map((b) =>
      getNumericMetric(b.dead_stock_value_cost ?? b.dead_stock_value_inr, b.dead_stock_value_formatted)
    ),
    1
  );
  const items = (d.items || []).slice(0, 4);
  const maxItemLocked = Math.max(
    ...items.map((item) =>
      getNumericMetric(item.locked_capital_cost ?? item.locked_capital_inr, item.locked_capital_formatted)
    ),
    1
  );

  return (
    <article className="cmd-card cmd-card-amber">
      <div className="cmd-card-head">
        <span className="cmd-badge cmd-badge-amber">
          <AlertTriangle size={13} />
          <span>{card.title}</span>
        </span>
        <span className="cmd-meta-pill">Priority Cash Risk</span>
      </div>

      <div className="cmd-loss-banner">
        <div>
          <span className="cmd-kpi-label">Trapped Working Capital</span>
          <strong className="cmd-loss-big">{d.total_locked_capital_formatted}</strong>
        </div>
        <div className="cmd-loss-daily">
          <span>~₹{Math.round(d.daily_carrying_loss_inr || 0).toLocaleString('en-IN')}/day</span>
          <small>capital bleed</small>
        </div>
      </div>

      {topBranches.length > 0 && (
        <div className="cmd-sublist">
          <span className="cmd-sublist-title">Branches Ranked by Trapped Cash</span>
          {topBranches.map((b) => {
            const val = getNumericMetric(
              b.dead_stock_value_cost ?? b.dead_stock_value_inr,
              b.dead_stock_value_formatted
            );
            const pct = calcBarPct(val, maxBranchDeadCash);
            return (
              <div key={b.branch} className="cmd-sublist-row cmd-sublist-row-bar">
                <span className="cmd-truncate">
                  #{b.rank} {b.branch} ({b.dead_stock_items_count.toLocaleString('en-IN')} SKUs)
                </span>
                <div className="cmd-inline-bar-track" aria-hidden="true">
                  <div className="cmd-inline-bar-fill" style={{ width: `${pct}%` }} />
                </div>
                <span className="cmd-mono cmd-text-amber">{b.dead_stock_value_formatted}</span>
              </div>
            );
          })}
        </div>
      )}

      {items.length > 0 && (
        <div className="cmd-sublist">
          <span className="cmd-sublist-title">Top Cash-Bleed Items</span>
          {items.map((item) => {
            const val = getNumericMetric(
              item.locked_capital_cost ?? item.locked_capital_inr,
              item.locked_capital_formatted
            );
            const pct = calcBarPct(val, maxItemLocked);
            return (
              <div key={`${item.branch}-${item.sku}-${item.product}`} className="cmd-sublist-row cmd-sublist-row-bar">
                <span className="cmd-truncate">
                  {item.product} <small className="cmd-dim">({item.branch} • {item.stock_qty}u)</small>
                </span>
                <div className="cmd-inline-bar-track" aria-hidden="true">
                  <div className="cmd-inline-bar-fill" style={{ width: `${pct}%` }} />
                </div>
                <span className="cmd-mono cmd-text-amber">
                  {item.locked_capital_formatted}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </article>
  );
}

function TransfersCard({ card, approvedTransferIds, onApproveTransfer }) {
  const { recommendations, total_opportunities_available, total_estimated_revenue_unlock_formatted } = card.data;

  return (
    <article className="cmd-card cmd-card-green">
      <div className="cmd-card-head">
        <span className="cmd-badge cmd-badge-green">
          <ArrowRightLeft size={13} />
          <span>{card.title}</span>
        </span>
        <span className="cmd-meta-pill">
          {total_opportunities_available} pairs • Unlocks {total_estimated_revenue_unlock_formatted}
        </span>
      </div>

      <div className="cmd-transfer-list">
        {(recommendations || []).slice(0, 4).map((t) => {
          const transferKey = `${t.from_branch}-${t.to_branch}-${t.product}`;
          const isApproved = approvedTransferIds.has(transferKey);
          return (
            <div key={transferKey} className="cmd-transfer-item">
              <div className="cmd-transfer-top">
                <div>
                  <span className="cmd-rank-tag">
                    {t.from_branch?.toUpperCase() === 'OFFICE' ? 'Office Warehouse' : 'Branch Move'} #{t.priority_rank || t.kantorovich_rank}
                  </span>
                  <h4 className="cmd-transfer-prod">{t.product}</h4>
                  <p className="cmd-transfer-route">
                    {t.from_branch} <span className="cmd-dim">({t.from_stock} stk, 0 sold 30d)</span>
                    {' → '}
                    <strong>{t.to_branch}</strong> <span className="cmd-dim">({t.to_stock} left, {t.to_sold_6m} sold)</span>
                  </p>
                </div>
                <div className="cmd-transfer-qty">
                  <strong>{t.recommended_units}u</strong>
                  <span>{t.revenue_recovery_per_unit_formatted}/u</span>
                </div>
              </div>

              <button
                type="button"
                className={`cmd-approve-btn ${isApproved ? 'approved' : ''}`}
                onClick={() => onApproveTransfer(transferKey, t)}
                disabled={isApproved}
              >
                {isApproved ? (
                  <>
                    <CheckCircle2 size={14} />
                    <span>Transfer Approved &amp; Dispatched</span>
                  </>
                ) : (
                  <>
                    <Check size={14} />
                    <span>Approve Transfer ({t.recommended_units} units)</span>
                  </>
                )}
              </button>
            </div>
          );
        })}
      </div>
    </article>
  );
}

function ProductSearchCard({ card }) {
  const { matches } = card.data;

  if (!matches || matches.length === 0) {
    return (
      <article className="cmd-card cmd-card-purple">
        <div className="cmd-card-head">
          <span className="cmd-badge cmd-badge-purple">
            <PackageSearch size={13} />
            <span>{card.title}</span>
          </span>
        </div>
        <p className="cmd-empty-note">No catalog products matched this query.</p>
      </article>
    );
  }

  return (
    <article className="cmd-card cmd-card-purple">
      <div className="cmd-card-head">
        <span className="cmd-badge cmd-badge-purple">
          <PackageSearch size={13} />
          <span>{card.title}</span>
        </span>
        <span className="cmd-meta-pill">{card.subtitle}</span>
      </div>

      <div className="cmd-product-list">
        {matches.slice(0, 3).map((m) => (
          <div key={`${m.sku}-${m.product}`} className="cmd-product-block">
            <div className="cmd-product-head">
              <div>
                <h4 className="cmd-product-name">{m.product}</h4>
                <p className="cmd-product-sub">
                  {m.brand || 'Retail'} • {m.category || 'SKU'} • Match: {m.match_type}
                </p>
              </div>
              <span className="cmd-tier-pill">
                <Sparkles size={11} />
                {m.stock_health?.grade || m.markowitz_portfolio?.markowitz_grade || 'Tracked'}
              </span>
            </div>

            <div className="cmd-kpi-strip">
              <div className="cmd-kpi-box">
                <span className="cmd-kpi-label">6M Sold</span>
                <strong className="cmd-kpi-value">{m.sold_6m}u</strong>
              </div>
              <div className="cmd-kpi-box">
                <span className="cmd-kpi-label">6M Revenue</span>
                <strong className="cmd-kpi-value">{m.revenue_6m_formatted}</strong>
              </div>
              <div className="cmd-kpi-box">
                <span className="cmd-kpi-label">Stock</span>
                <strong className="cmd-kpi-value">{m.current_stock}u</strong>
              </div>
            </div>

            {Array.isArray(m.by_branch) && m.by_branch.length > 0 && (
              <div className="cmd-chip-row">
                {m.by_branch.slice(0, 5).map((b) => (
                  <span key={b.branch} className="cmd-mini-chip">
                    {b.branch}: {b.sold_6m} sold / {b.current_stock} stk
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </article>
  );
}

export default function LiveInsightCards({
  cards,
  approvedTransferIds,
  onApproveTransfer,
}) {
  if (!cards || cards.length === 0) return null;

  return (
    <div className="cmd-cards-grid">
      {cards.map((card) => {
        if (card.type === 'branch_overview') {
          return <BranchOverviewCard key={card.id} card={card} />;
        }
        if (card.type === 'branch_detail') {
          return <BranchDetailCard key={card.id} card={card} />;
        }
        if (card.type === 'dead_stock') {
          return <DeadStockCard key={card.id} card={card} />;
        }
        if (card.type === 'transfers') {
          return (
            <TransfersCard
              key={card.id}
              card={card}
              approvedTransferIds={approvedTransferIds}
              onApproveTransfer={onApproveTransfer}
            />
          );
        }
        if (card.type === 'product_search') {
          return <ProductSearchCard key={card.id} card={card} />;
        }
        return null;
      })}
    </div>
  );
}
