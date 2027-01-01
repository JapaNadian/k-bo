import React, { useRef, useState } from 'react';
import { ArrowUp, Check, Clock, Scissors, SkipForward, Sparkles, Tag } from 'lucide-react';
import { BUCKET_META, CATEGORY_BY_ID } from '../data/categories';
import { formatCurrency } from '../lib/sync';
import type { BudgetTransaction } from '../types';

interface SwipeCardProps {
  transaction: BudgetTransaction;
  nextTransaction?: BudgetTransaction;
  onAccept: (note?: string) => void;
  onSkip: () => void;
  onOpenPicker: () => void;
  onSplit: () => void;
}

const SWIPE_THRESHOLD = 95;
const UP_THRESHOLD = -85;

export function SwipeCard({
  transaction,
  nextTransaction,
  onAccept,
  onSkip,
  onOpenPicker,
  onSplit,
}: SwipeCardProps) {
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [exitDirection, setExitDirection] = useState<'right' | 'left' | null>(null);
  const [quickNote, setQuickNote] = useState(transaction.note);
  const startRef = useRef<{ x: number; y: number } | null>(null);

  const suggestedCat = transaction.suggestedCategoryId
    ? CATEGORY_BY_ID[transaction.suggestedCategoryId]
    : null;
  const bucketStyle = suggestedCat ? BUCKET_META[suggestedCat.bucket] : null;
  const isIncome = transaction.amountCents > 0;

  const triggerExit = (dir: 'right' | 'left') => {
    setExitDirection(dir);
    setTimeout(() => {
      if (dir === 'right') {
        onAccept(quickNote);
      } else {
        onSkip();
      }
      setExitDirection(null);
      setOffset({ x: 0, y: 0 });
      setQuickNote('');
    }, 180);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Ignore drags starting on interactive inputs/buttons inside the card
    const target = e.target as HTMLElement;
    if (target.closest('input, button, textarea')) return;
    startRef.current = { x: e.clientX, y: e.clientY };
    setIsDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!startRef.current || !isDragging) return;
    setOffset({
      x: e.clientX - startRef.current.x,
      y: e.clientY - startRef.current.y,
    });
  };

  const handlePointerUp = () => {
    if (!isDragging) return;
    setIsDragging(false);
    startRef.current = null;

    if (offset.x > SWIPE_THRESHOLD) {
      triggerExit('right');
    } else if (offset.x < -SWIPE_THRESHOLD) {
      triggerExit('left');
    } else if (offset.y < UP_THRESHOLD && Math.abs(offset.x) < 70) {
      setOffset({ x: 0, y: 0 });
      onOpenPicker();
    } else {
      setOffset({ x: 0, y: 0 });
    }
  };

  const rightOpacity = Math.min(1, Math.max(0, offset.x / SWIPE_THRESHOLD));
  const leftOpacity = Math.min(1, Math.max(0, -offset.x / SWIPE_THRESHOLD));
  const upOpacity =
    offset.y < 0 && Math.abs(offset.x) < 70
      ? Math.min(1, Math.max(0, offset.y / UP_THRESHOLD))
      : 0;

  const translateX =
    exitDirection === 'right' ? 420 : exitDirection === 'left' ? -420 : offset.x;
  const translateY = exitDirection ? 24 : offset.y * 0.45;
  const rotation = translateX / 22;

  return (
    <div className="card-stack">
      {nextTransaction && (
        <div className="swipe-card swipe-card-behind" aria-hidden="true">
          <div className="card-top-row">
            <span className="date-pill">{nextTransaction.date}</span>
            <span className="amount-sm">{formatCurrency(nextTransaction.amountCents)}</span>
          </div>
          <div className="merchant-title">{nextTransaction.merchant}</div>
        </div>
      )}

      <div
        className={`swipe-card swipe-card-front ${isDragging ? 'is-dragging' : ''}`}
        style={{
          transform: `translate3d(${translateX}px, ${translateY}px, 0) rotate(${rotation}deg)`,
          opacity: exitDirection ? 0 : 1,
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        {/* Swipe feedback stamps */}
        <div className="stamp stamp-right" style={{ opacity: rightOpacity }}>
          <Check size={16} strokeWidth={2.75} />
          SAVE
        </div>
        <div className="stamp stamp-left" style={{ opacity: leftOpacity }}>
          <SkipForward size={16} strokeWidth={2.75} />
          SKIP
        </div>
        <div className="stamp stamp-up" style={{ opacity: upOpacity }}>
          <ArrowUp size={16} strokeWidth={2.75} />
          CHANGE
        </div>

        <div className="card-top-row">
          <span className="date-pill">{transaction.date}</span>
          {transaction.status === 'pending' && (
            <span className="status-pill pending">
              <Clock size={12} />
              Pending
            </span>
          )}
        </div>

        <div className={`card-amount ${isIncome ? 'is-income' : ''}`}>
          {formatCurrency(transaction.amountCents)}
        </div>

        <div className="merchant-title">{transaction.merchant}</div>
        <div className="merchant-desc">{transaction.description}</div>

        <div className="suggested-box">
          <div className="suggested-header">
            <Sparkles size={13} />
            Suggested category
          </div>
          {suggestedCat && bucketStyle ? (
            <button
              type="button"
              className="suggested-chip"
              onClick={onOpenPicker}
              style={{
                color: bucketStyle.color,
                backgroundColor: bucketStyle.bg,
              }}
            >
              <Tag size={14} />
              <span>{suggestedCat.label}</span>
              <span className="bucket-dot">· {bucketStyle.shortLabel}</span>
            </button>
          ) : (
            <button type="button" className="suggested-chip empty" onClick={onOpenPicker}>
              Tap to choose category
            </button>
          )}
        </div>

        <div className="note-row">
          <input
            type="text"
            className="note-input"
            placeholder="Optional note (e.g. groceries + paper towels)"
            value={quickNote}
            onChange={(e) => setQuickNote(e.target.value)}
            aria-label="Transaction note"
          />
        </div>

        <div className="swipe-hints">
          <span>← Skip</span>
          <span>↑ Pick category</span>
          <span>Approve →</span>
        </div>
      </div>

      {/* Thumb-friendly action bar for one-handed iPhone use */}
      <div className="action-bar">
        <button
          type="button"
          className="action-btn action-skip"
          onClick={() => triggerExit('left')}
          aria-label="Skip transaction"
        >
          <SkipForward size={20} />
          <span>Skip</span>
        </button>

        <button
          type="button"
          className="action-btn action-pick"
          onClick={onOpenPicker}
          aria-label="Choose category"
        >
          <Tag size={20} />
          <span>Category</span>
        </button>

        <button
          type="button"
          className="action-btn action-split"
          onClick={onSplit}
          disabled={transaction.status === 'pending'}
          title={
            transaction.status === 'pending'
              ? 'Pending transactions can be split after they post'
              : 'Split into multiple categorized records'
          }
          aria-label="Split transaction"
        >
          <Scissors size={20} />
          <span>Split</span>
        </button>

        <button
          type="button"
          className="action-btn action-accept"
          onClick={() => triggerExit('right')}
          aria-label="Approve suggested category"
        >
          <Check size={22} strokeWidth={2.5} />
          <span>Approve</span>
        </button>
      </div>
    </div>
  );
}
