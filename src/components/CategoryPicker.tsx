import { useMemo, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import { BUCKET_META, BUCKET_ORDER, CATEGORIES } from '../data/categories';
import { formatCurrency } from '../lib/sync';
import type { BudgetBucket, BudgetTransaction } from '../types';

interface CategoryPickerProps {
  transaction: BudgetTransaction;
  initialNote: string;
  onSelect: (categoryId: string, note: string) => void;
  onClose: () => void;
}

export function CategoryPicker({
  transaction,
  initialNote,
  onSelect,
  onClose,
}: CategoryPickerProps) {
  const [query, setQuery] = useState('');
  const [activeBucket, setActiveBucket] = useState<BudgetBucket | 'All'>('All');
  const [note, setNote] = useState(initialNote);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return CATEGORIES.filter((cat) => {
      if (activeBucket !== 'All' && cat.bucket !== activeBucket) return false;
      if (!q) return true;
      return (
        cat.label.toLowerCase().includes(q) ||
        cat.bucketLabel.toLowerCase().includes(q)
      );
    });
  }, [query, activeBucket]);

  return (
    <div className="sheet-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="sheet-panel" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <div className="sheet-header">
          <div>
            <div className="sheet-title">{transaction.merchant}</div>
            <div className="sheet-subtitle">
              {formatCurrency(transaction.amountCents)} · {transaction.date}
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>

        <input
          type="text"
          className="note-input sheet-note"
          placeholder="What was it for? (optional note)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />

        <div className="search-wrap">
          <Search size={16} className="search-icon" />
          <input
            type="text"
            className="search-input"
            placeholder="Search categories from your key tab…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
          />
        </div>

        <div className="bucket-pills">
          <button
            type="button"
            className={`pill ${activeBucket === 'All' ? 'active' : ''}`}
            onClick={() => setActiveBucket('All')}
          >
            All
          </button>
          {BUCKET_ORDER.map((bucket) => (
            <button
              key={bucket}
              type="button"
              className={`pill ${activeBucket === bucket ? 'active' : ''}`}
              onClick={() => setActiveBucket(bucket)}
            >
              {BUCKET_META[bucket].shortLabel}
            </button>
          ))}
        </div>

        <div className="category-list">
          {filtered.map((cat) => {
            const meta = BUCKET_META[cat.bucket];
            const isSelected =
              cat.id === (transaction.categoryId ?? transaction.suggestedCategoryId);
            return (
              <button
                key={cat.id}
                type="button"
                className={`category-row ${isSelected ? 'selected' : ''}`}
                onClick={() => onSelect(cat.id, note)}
              >
                <div>
                  <div className="category-name">{cat.label}</div>
                  <div className="category-bucket" style={{ color: meta.color }}>
                    {meta.label}
                  </div>
                </div>
                {isSelected && <Check size={18} className="check-accent" />}
              </button>
            );
          })}
          {filtered.length === 0 && (
            <div className="empty-state-sm">No matching categories.</div>
          )}
        </div>
      </div>
    </div>
  );
}
