import { useMemo, useState } from 'react';
import { Plus, Scissors, Trash2, X } from 'lucide-react';
import { BUCKET_META, BUCKET_ORDER, CATEGORIES } from '../data/categories';
import { formatCurrency } from '../lib/sync';
import type { BudgetTransaction, SplitPartInput } from '../types';

interface SplitEditorProps {
  transaction: BudgetTransaction;
  onSave: (parts: SplitPartInput[]) => void;
  onClose: () => void;
}

interface EditablePart {
  /** Dollar amount as typed; ignored for the last part, which auto-fills the remainder. */
  amount: string;
  categoryId: string;
  note: string;
}

const emptyPart = (): EditablePart => ({ amount: '', categoryId: '', note: '' });

function parseDollarsToCents(value: string): number | null {
  const n = Number(value);
  if (value.trim() === '' || !Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

export function SplitEditor({ transaction, onSave, onClose }: SplitEditorProps) {
  const [parts, setParts] = useState<EditablePart[]>(() => [
    { ...emptyPart(), categoryId: transaction.suggestedCategoryId ?? '' },
    emptyPart(),
  ]);
  const [error, setError] = useState('');

  const totalAbsCents = Math.abs(transaction.amountCents);
  const sign = transaction.amountCents < 0 ? -1 : 1;

  // Manual parts are all but the last; the last part gets whatever remains so
  // the parts always sum exactly to the original transaction amount.
  const manualCents = useMemo(
    () =>
      parts.slice(0, -1).map((p) => parseDollarsToCents(p.amount)),
    [parts]
  );
  const manualSum = manualCents.reduce<number>((sum, c) => sum + (c ?? 0), 0);
  const remainderAbsCents = totalAbsCents - manualSum;

  const updatePart = (index: number, patch: Partial<EditablePart>) => {
    setError('');
    setParts((prev) => prev.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  };

  const addPart = () => {
    if (remainderAbsCents <= 0) {
      setError('The parts already use up the full amount — reduce one before adding another.');
      return;
    }
    setError('');
    setParts((prev) => {
      // Freeze the current auto-remainder as the manual amount of the part
      // that is about to stop being last, then append a new remainder part.
      const frozen = prev.map((p, i) =>
        i === prev.length - 1
          ? { ...p, amount: (remainderAbsCents / 100).toFixed(2) }
          : p
      );
      return [...frozen, emptyPart()];
    });
  };

  const removePart = (index: number) => {
    if (parts.length <= 2) return;
    setError('');
    setParts((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSave = () => {
    if (parts.some((p) => !p.categoryId)) {
      setError('Choose a category for every part.');
      return;
    }
    if (manualCents.some((c) => c === null || c <= 0)) {
      setError('Enter an amount greater than $0 for every part except the last.');
      return;
    }
    if (remainderAbsCents <= 0) {
      setError('The parts add up to more than the transaction amount.');
      return;
    }
    const splitParts: SplitPartInput[] = parts.map((p, i) => ({
      amountCents:
        (i === parts.length - 1 ? remainderAbsCents : (manualCents[i] as number)) * sign,
      categoryId: p.categoryId,
      note: p.note,
    }));
    onSave(splitParts);
  };

  return (
    <div className="sheet-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="sheet-panel" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <div className="sheet-header">
          <div>
            <div className="sheet-title">
              <Scissors size={17} aria-hidden /> Split transaction
            </div>
            <div className="sheet-subtitle">
              {transaction.merchant} · {formatCurrency(transaction.amountCents)} ·{' '}
              {transaction.date}
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>

        <p className="split-help">
          Enter amounts for all but the last part — the last part automatically gets the
          remainder so the total matches exactly.
        </p>

        {error && <div className="form-error">{error}</div>}

        <div className="split-parts">
          {parts.map((part, i) => {
            const isLast = i === parts.length - 1;
            return (
              <div className="split-part" key={i}>
                <div className="split-part-head">
                  <span className="split-part-label">
                    Part {i + 1}
                    {isLast ? ' (remainder)' : ''}
                  </span>
                  {parts.length > 2 && (
                    <button
                      type="button"
                      className="mini-icon-btn"
                      onClick={() => removePart(i)}
                      aria-label={`Remove part ${i + 1}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
                <div className="split-fields">
                  <input
                    type="text"
                    className="form-input"
                    inputMode="decimal"
                    placeholder="Amount ($)"
                    aria-label={`Part ${i + 1} amount`}
                    value={
                      isLast
                        ? remainderAbsCents >= 0
                          ? (remainderAbsCents / 100).toFixed(2)
                          : '0.00'
                        : part.amount
                    }
                    disabled={isLast}
                    onChange={(e) => updatePart(i, { amount: e.target.value })}
                  />
                  <select
                    className="form-input"
                    aria-label={`Part ${i + 1} category`}
                    value={part.categoryId}
                    onChange={(e) => updatePart(i, { categoryId: e.target.value })}
                  >
                    <option value="" disabled>
                      Choose category…
                    </option>
                    {BUCKET_ORDER.map((bucket) => (
                      <optgroup key={bucket} label={BUCKET_META[bucket].label}>
                        {CATEGORIES.filter((c) => c.bucket === bucket).map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Note for this part (optional)"
                    aria-label={`Part ${i + 1} note`}
                    value={part.note}
                    onChange={(e) => updatePart(i, { note: e.target.value })}
                  />
                </div>
              </div>
            );
          })}
        </div>

        <div className="split-actions">
          <button type="button" className="secondary-btn" onClick={addPart}>
            <Plus size={15} /> Add part
          </button>
          <button type="button" className="primary-btn split-save" onClick={handleSave}>
            Split into {parts.length} records
          </button>
        </div>
      </div>
    </div>
  );
}
