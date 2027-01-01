import { useState } from 'react';
import { Check, Copy, RotateCcw, Sheet } from 'lucide-react';
import { BUCKET_META, CATEGORY_BY_ID } from '../data/categories';
import { buildCheckingTsv, formatCurrency } from '../lib/sync';
import { appendToSheet } from '../lib/serverApi';
import type { BudgetTransaction } from '../types';

interface ReviewedSheetProps {
  transactions: BudgetTransaction[];
  onReopen: (externalId: string) => void;
  /** True when the deployed server (with Google credentials) owns persistence. */
  serverMode?: boolean;
  /** True when cards come from / write back to the Google Sheet directly. */
  sheetMode?: boolean;
  /** Called after a successful Google Sheets append so the app reloads server state. */
  onSheetAppended?: () => Promise<void> | void;
}

/**
 * Clipboard copy with fallback for insecure origins.
 * `navigator.clipboard` is undefined on http://192.168.x.x (the iPhone/LAN
 * flow in the README), and can reject on permission errors, so fall back to
 * the legacy textarea + execCommand('copy') path (still works in iOS Safari
 * from a tap handler). Returns false if both fail so the UI can show the
 * TSV for manual copying.
 */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    throw new Error('clipboard API unavailable');
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      document.body.removeChild(textarea);
    }
  }
}

export function ReviewedSheet({ transactions, onReopen, serverMode, sheetMode, onSheetAppended }: ReviewedSheetProps) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [appending, setAppending] = useState(false);
  const [appendMessage, setAppendMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const categorized = transactions
    .filter((t) => t.status !== 'removed' && t.reviewStatus === 'categorized')
    .sort((a, b) => b.date.localeCompare(a.date));

  const skipped = transactions.filter(
    (t) => t.status !== 'removed' && t.reviewStatus === 'skipped'
  );

  const handleCopyTsv = async () => {
    const tsv = buildCheckingTsv(categorized);
    if (await copyText(tsv)) {
      setCopyFailed(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } else {
      setCopyFailed(true);
    }
  };

  const unexportedCount = categorized.filter((t) => !t.exportedAt).length;

  const handleAppendToSheet = async () => {
    setAppending(true);
    setAppendMessage(null);
    try {
      const appended = await appendToSheet();
      await onSheetAppended?.();
      setAppendMessage({
        ok: true,
        text:
          appended > 0
            ? `✅ Appended ${appended} row${appended === 1 ? '' : 's'} to your Google Sheet’s Checking tab.`
            : 'No new rows to append — everything categorized is already in Google Sheets.',
      });
    } catch (err) {
      setAppendMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Append to Google Sheet failed.',
      });
    } finally {
      setAppending(false);
    }
  };

  return (
    <div className="ledger-view">
      <div className="ledger-header-card">
        <div>
          <div className="ledger-title">Ready for Checking tab</div>
          <div className="ledger-subtitle">
            {sheetMode ? (
              <>
                {categorized.length} categorized this session · already updated in{' '}
                <strong>Master - Budget</strong>
              </>
            ) : (
              <>
                {categorized.length} categorized · paste directly into{' '}
                <strong>Master - Budget</strong>
              </>
            )}
          </div>
        </div>
        {!sheetMode && (
          <button
            type="button"
            className="copy-btn"
            disabled={categorized.length === 0}
            onClick={handleCopyTsv}
          >
            {copied ? <Check size={15} /> : <Copy size={15} />}
            {copied ? 'Copied!' : 'Copy for Sheets'}
          </button>
        )}
      </div>

      {sheetMode && (
        <div className="sheet-export-msg">
          Categorized here writes straight back to your Google Sheet (category in
          A:E, your note in M, marked Y in O) — nothing to copy or append.
        </div>
      )}

      {serverMode && (
        <div className="sheet-export-actions">
          <button
            type="button"
            className="primary-btn"
            disabled={unexportedCount === 0 || appending}
            onClick={handleAppendToSheet}
          >
            <Sheet size={16} />
            {appending
              ? 'Sending to Google Sheets…'
              : unexportedCount > 0
                ? `Append ${unexportedCount} to Google Sheet`
                : 'All rows already in Google Sheet'}
          </button>
          {appendMessage && (
            <div
              className={`sheet-export-msg ${appendMessage.ok ? '' : 'is-error'}`}
              role="status"
            >
              {appendMessage.text}
            </div>
          )}
        </div>
      )}

      {copyFailed && (
        <div className="copy-fallback">
          <div className="copy-fallback-label">
            Automatic copy was blocked — select all below and copy manually:
          </div>
          <textarea
            className="copy-fallback-text"
            readOnly
            value={buildCheckingTsv(categorized)}
            onFocus={(e) => e.currentTarget.select()}
            rows={Math.min(10, categorized.length + 2)}
          />
        </div>
      )}

      {categorized.length === 0 ? (
        <div className="empty-card">
          Swipe right on a card to approve its category, and it will appear here
          formatted for your <strong>Checking</strong> tab.
        </div>
      ) : (
        <div className="ledger-list">
          {categorized.map((txn) => {
            const cat = txn.categoryId ? CATEGORY_BY_ID[txn.categoryId] : null;
            const meta = cat ? BUCKET_META[cat.bucket] : null;
            return (
              <div key={txn.externalId} className="ledger-row">
                <div className="ledger-row-main">
                  <div className="ledger-merchant">{txn.merchant}</div>
                  <div className="ledger-meta">
                    <span>{txn.date}</span>
                    {cat && meta && (
                      <span
                        className="mini-badge"
                        style={{ color: meta.color, backgroundColor: meta.bg }}
                      >
                        {cat.label}
                      </span>
                    )}
                  </div>
                  {txn.note && <div className="ledger-note">“{txn.note}”</div>}
                </div>
                <div className="ledger-row-right">
                  <span
                    className={`ledger-amount ${txn.amountCents > 0 ? 'is-income' : ''}`}
                  >
                    {formatCurrency(txn.amountCents)}
                  </span>
                  <button
                    type="button"
                    className="mini-icon-btn"
                    onClick={() => onReopen(txn.externalId)}
                    title="Move back to swipe queue"
                  >
                    <RotateCcw size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {skipped.length > 0 && (
        <div className="skipped-section">
          <div className="section-label">Skipped ({skipped.length})</div>
          <div className="ledger-list">
            {skipped.map((txn) => (
              <div key={txn.externalId} className="ledger-row">
                <div className="ledger-row-main">
                  <div className="ledger-merchant">{txn.merchant}</div>
                  <div className="ledger-meta">{txn.date}</div>
                </div>
                <div className="ledger-row-right">
                  <span className="ledger-amount">
                    {formatCurrency(txn.amountCents)}
                  </span>
                  <button
                    type="button"
                    className="mini-icon-btn"
                    onClick={() => onReopen(txn.externalId)}
                    title="Review again"
                  >
                    <RotateCcw size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
