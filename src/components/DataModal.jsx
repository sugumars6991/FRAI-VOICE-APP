import React from 'react';
import { X, Download, Table2 } from 'lucide-react';
import { formatInr } from '../engine/inventoryEngine.js';

export default function DataModal({
  isOpen,
  onClose,
  snapshot,
  isCustomCsv,
  onDownloadCsv,
}) {
  if (!isOpen) return null;

  const { enrichedRows, salesSummary } = snapshot;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="data-modal-title"
      onClick={onClose}
    >
      <div className="modal-sheet modal-sheet-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="modal-title-row">
            <Table2 size={16} className="modal-icon" />
            <div>
              <h2 id="data-modal-title">
                {isCustomCsv ? 'Live Uploaded Store Data' : 'Live 3-Branch Store Dataset'}
              </h2>
              <p className="modal-sub">
                {enrichedRows.length} SKU-branch rows • Total today&apos;s sales{' '}
                {formatInr(salesSummary.totalSalesInr)}
              </p>
            </div>
          </div>

          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            aria-label="Close data modal"
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-toolbar">
          <div className="branch-sales-pills">
            {salesSummary.branches.map((b) => (
              <span key={b.branch} className="branch-sales-chip">
                {b.branch}: {formatInr(b.today_sales_inr)}
              </span>
            ))}
          </div>

          <button
            type="button"
            className="download-csv-btn"
            onClick={onDownloadCsv}
          >
            <Download size={13} />
            <span>Download Sample CSV</span>
          </button>
        </div>

        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Branch</th>
                <th>SKU</th>
                <th>Qty</th>
                <th>Avg/Day</th>
                <th>Cover</th>
                <th>Idle</th>
                <th>Cost</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {enrichedRows.map((row) => {
                const statusLabel = row.is_stockout_risk
                  ? 'Stockout'
                  : row.is_stale_sale
                    ? 'Dead Stock'
                    : row.days_of_cover >= 30
                      ? 'Surplus'
                      : 'Healthy';

                const statusClass = row.is_stockout_risk
                  ? 'tag-red'
                  : row.is_stale_sale
                    ? 'tag-amber'
                    : row.days_of_cover >= 30
                      ? 'tag-green'
                      : 'tag-neutral';

                return (
                  <tr key={`${row.branch}-${row.sku}`}>
                    <td>{row.branch}</td>
                    <td className="sku-cell">{row.sku}</td>
                    <td className="num-cell">{row.stock_qty}</td>
                    <td className="num-cell">{row.avg_daily_sales}</td>
                    <td className="num-cell">{row.days_of_cover}d</td>
                    <td className="num-cell">{row.days_since_last_sale}d</td>
                    <td className="num-cell">{formatInr(row.unit_cost)}</td>
                    <td>
                      <span className={`status-tag ${statusClass}`}>{statusLabel}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
