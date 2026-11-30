import React from 'react';
import {
  AlertTriangle,
  Lock,
  ArrowRightLeft,
  TrendingUp,
  MessageSquare,
  ShieldCheck,
  X,
  Volume2,
  Sparkles,
} from 'lucide-react';
import { formatInr } from '../engine/inventoryEngine.js';

function StockCard({ card }) {
  const { primary, allBranches } = card.data;
  const isRed = card.color === 'red';

  return (
    <article className={`insight-card ${isRed ? 'card-red' : 'card-blue'}`}>
      <div className="card-head">
        <span className="card-badge">
          <AlertTriangle size={13} />
          <span>{card.title}</span>
        </span>
        <span className="card-branch-chip">{primary.branch}</span>
      </div>

      <div className="card-main-row">
        <div>
          <h3 className="card-sku">{primary.sku}</h3>
          <p className="card-sub">
            Avg {primary.avg_daily_sales}/day • Selling {formatInr(primary.selling_price)}
          </p>
        </div>
        <div className="card-metric-right">
          <span className="metric-big">{primary.stock_qty}</span>
          <span className="metric-unit">units left</span>
        </div>
      </div>

      <div className="card-footer-pills">
        <span className={`cover-pill ${isRed ? 'cover-danger' : 'cover-ok'}`}>
          {primary.days_of_cover} days cover
        </span>
        {allBranches.length > 1 && (
          <span className="other-branches-text">
            {allBranches
              .filter((b) => b.branch !== primary.branch)
              .map((b) => `${b.branch}: ${b.stock_qty}`)
              .join(' • ')}
          </span>
        )}
      </div>
    </article>
  );
}

function SlowMovingCard({ card }) {
  const {
    deadStockItems,
    deadStockLockedInr,
    surplusOnlyItems,
    totalSlowMovingInr,
  } = card.data;

  const displayAmount =
    deadStockLockedInr > 0 ? deadStockLockedInr : totalSlowMovingInr;
  const displayItems =
    deadStockItems.length > 0 ? deadStockItems : card.data.allSlowMoving;

  return (
    <article className="insight-card card-amber">
      <div className="card-head">
        <span className="card-badge">
          <Lock size={13} />
          <span>{card.title}</span>
        </span>
        <span className="card-branch-chip">{displayItems.length} idle SKUs</span>
      </div>

      <div className="card-main-row">
        <div>
          <h3 className="card-sku">{formatInr(displayAmount)}</h3>
          <p className="card-sub">Locked capital (14+ days no sale)</p>
        </div>
      </div>

      <div className="chip-list">
        {displayItems.slice(0, 3).map((item) => (
          <span key={`${item.branch}-${item.sku}`} className="mini-item-chip">
            {item.sku} ({item.branch}): {formatInr(item.locked_capital)}
          </span>
        ))}
        {displayItems.length > 3 && (
          <span className="mini-item-chip">
            +{displayItems.length - 3} more accessories
          </span>
        )}
      </div>

      {surplusOnlyItems.length > 0 && (
        <p className="card-note-line">
          Note: {surplusOnlyItems[0].sku} at {surplusOnlyItems[0].branch} has{' '}
          {surplusOnlyItems[0].days_of_cover}d surplus (eligible for transfer).
        </p>
      )}
    </article>
  );
}

function TransferCard({ card, onDraftTransfer, showDraftButton }) {
  const t = card.data;

  return (
    <article className="insight-card card-green">
      <div className="card-head">
        <span className="card-badge">
          <ArrowRightLeft size={13} />
          <span>{card.title}</span>
        </span>
        <span className="card-branch-chip">Keeps {t.sourceCoverAfter}d safe cover</span>
      </div>

      <div className="card-main-row">
        <div>
          <h3 className="card-sku">
            {t.fromBranch} → {t.toBranch}
          </h3>
          <p className="card-sub">
            {t.sku} • Dest rises {t.destCoverBefore}d → {t.destCoverAfter}d
          </p>
        </div>
        <div className="card-metric-right">
          <span className="metric-big">{t.units}</span>
          <span className="metric-unit">units</span>
        </div>
      </div>

      {showDraftButton && (
        <button
          type="button"
          className="inline-transfer-cta"
          onClick={onDraftTransfer}
        >
          <MessageSquare size={14} />
          <span>Prepare WhatsApp Transfer Draft</span>
        </button>
      )}
    </article>
  );
}

function SalesCard({ card }) {
  const { totalSalesInr, highestBranch, lowestBranch, branches } = card.data;
  const middleBranches = branches.slice(1, -1);

  return (
    <article className="insight-card card-blue">
      <div className="card-head">
        <span className="card-badge">
          <TrendingUp size={13} />
          <span>{card.title}</span>
        </span>
        <span className="card-branch-chip">{branches.length} Branches</span>
      </div>

      <div className="card-main-row">
        <div>
          <p className="card-sub">Total Today&apos;s Revenue</p>
          <h3 className="card-sku sales-total">{formatInr(totalSalesInr)}</h3>
        </div>
      </div>

      <div className="sales-split-grid">
        {highestBranch && (
          <div className="sales-box sales-top">
            <span className="sales-label">Top Branch</span>
            <strong>{highestBranch.branch}</strong>
            <span className="sales-val">
              {formatInr(highestBranch.today_sales_inr)}
            </span>
          </div>
        )}
        {lowestBranch && (
          <div className="sales-box sales-low">
            <span className="sales-label">Lowest Branch</span>
            <strong>{lowestBranch.branch}</strong>
            <span className="sales-val">
              {formatInr(lowestBranch.today_sales_inr)}
            </span>
          </div>
        )}
      </div>

      {middleBranches.length > 0 && (
        <div className="card-footer-pills">
          {middleBranches.map((b) => (
            <span key={b.branch} className="other-branches-text">
              {b.branch}: {formatInr(b.today_sales_inr)}
            </span>
          ))}
        </div>
      )}
    </article>
  );
}

function WhatsAppDraftCard({ draft, onCancel, onApprove }) {
  const { transfer, message, whatsappUrl } = draft;

  return (
    <section className="whatsapp-gate-card" aria-label="WhatsApp confirmation gate">
      <div className="gate-header">
        <div className="gate-title-wrap">
          <ShieldCheck size={16} />
          <h3>Safety Confirmation Gate</h3>
        </div>
        <span className="gate-pill">Read-back Verified</span>
      </div>

      <div className="gate-summary-bar">
        <span>
          <strong>{transfer.units} units</strong> {transfer.sku}
        </span>
        <span>
          {transfer.fromBranch} → {transfer.toBranch}
        </span>
      </div>

      <pre className="whatsapp-draft-box">{message}</pre>

      <div className="gate-actions">
        <a
          href={whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="btn-approve-wa"
          onClick={onApprove}
        >
          <MessageSquare size={16} />
          <span>Approve &amp; Open WhatsApp</span>
        </a>
        <button type="button" className="btn-cancel-wa" onClick={onCancel}>
          <X size={16} />
          <span>Cancel</span>
        </button>
      </div>
    </section>
  );
}

export default function InsightCards({
  response,
  onSelectQuickReply,
  onTriggerSample,
  onCancelTransfer,
  onApproveTransfer,
  whatsappOpenedNotice,
}) {
  if (!response) {
    return (
      <div className="welcome-stage">
        <div className="welcome-card">
          <div className="welcome-badge">
            <Sparkles size={14} />
            <span>Tanglish Voice Manager</span>
          </div>
          <h2>Vanakkam! Ask FRAI about stock, locked cash, or today&apos;s sales.</h2>
          <p>
            Tap the glowing mic below and speak in English or Tanglish, or tap a
            quick voice demo below.
          </p>

          <div className="welcome-try-speaking">
            <span className="try-speaking-label">Try speaking:</span>
            <ul className="try-speaking-list">
              <li>&ldquo;Which branch is doing worst?&rdquo;</li>
              <li>&ldquo;What is running out of stock?&rdquo;</li>
              <li>&ldquo;Tambaram Samsung A55 stock evlo?&rdquo;</li>
            </ul>
          </div>
        </div>
      </div>
    );
  }

  const {
    spokenText,
    statusNote,
    cards = [],
    quickReplies = [],
    whatsappDraft,
  } = response;

  return (
    <div className="insights-scroll">
      <div className="frai-reply-bubble">
        <div className="reply-speaker-icon">
          <Volume2 size={14} />
        </div>
        <div className="reply-text-wrap">
          <p className="reply-spoken">{spokenText}</p>
          {statusNote && <span className="reply-note">{statusNote}</span>}
        </div>
      </div>

      {quickReplies.length > 0 && (
        <div className="ambiguity-card">
          <p className="ambiguity-label">Tap to clarify model:</p>
          <div className="ambiguity-chips">
            {quickReplies.map((chip) => (
              <button
                key={chip.label}
                type="button"
                className="quick-reply-chip"
                onClick={() => onSelectQuickReply(chip.query)}
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {cards.length > 0 && (
        <div className="cards-stack">
          {cards.slice(0, 3).map((card, idx) => {
            if (card.type === 'stock') {
              return <StockCard key={`stock-${idx}`} card={card} />;
            }
            if (card.type === 'slow_moving') {
              return <SlowMovingCard key={`slow-${idx}`} card={card} />;
            }
            if (card.type === 'transfer') {
              return (
                <TransferCard
                  key={`transfer-${idx}`}
                  card={card}
                  showDraftButton={!whatsappDraft}
                  onDraftTransfer={() =>
                    onTriggerSample('Okay, transfer message anuppu')
                  }
                />
              );
            }
            if (card.type === 'sales') {
              return <SalesCard key={`sales-${idx}`} card={card} />;
            }
            return null;
          })}
        </div>
      )}

      {whatsappDraft && (
        <WhatsAppDraftCard
          draft={whatsappDraft}
          onCancel={onCancelTransfer}
          onApprove={onApproveTransfer}
        />
      )}

      {whatsappOpenedNotice && (
        <div className="wa-dispatched-toast" role="status">
          {whatsappOpenedNotice}
        </div>
      )}
    </div>
  );
}
