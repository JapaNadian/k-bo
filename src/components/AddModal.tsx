import React, { useState } from 'react';
import { Upload, X } from 'lucide-react';
import { parseBankCsv } from '../lib/sync';
import type { PlaidRawTransaction } from '../types';

interface AddModalProps {
  onImport: (items: PlaidRawTransaction[], source: 'csv' | 'manual') => void;
  onClose: () => void;
}

export function AddModal({ onImport, onClose }: AddModalProps) {
  const [tab, setTab] = useState<'csv' | 'manual'>('csv');
  const [error, setError] = useState('');
  const [merchant, setMerchant] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [type, setType] = useState<'expense' | 'income'>('expense');

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseBankCsv(text);
    if (parsed.length === 0) {
      setError('Could not find Date, Amount, and Description columns in that CSV.');
      return;
    }
    onImport(parsed, 'csv');
    onClose();
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(amount);
    if (!merchant.trim() || Number.isNaN(num) || num <= 0) {
      setError('Please enter a store name and a valid dollar amount.');
      return;
    }
    // Convert to Plaid sign convention (outflow positive, inflow negative)
    const plaidAmount = type === 'expense' ? num : -num;
    onImport(
      [
        {
          transaction_id: `manual_${Date.now()}`,
          account_id: 'acc_manual',
          amount: plaidAmount,
          date,
          name: merchant.trim(),
          merchant_name: merchant.trim(),
          pending: false,
        },
      ],
      'manual'
    );
    onClose();
  };

  return (
    <div className="sheet-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="sheet-panel sheet-compact" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <div className="sheet-header">
          <div className="sheet-title">Add Transactions</div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>

        <div className="segmented">
          <button
            type="button"
            className={tab === 'csv' ? 'active' : ''}
            onClick={() => {
              setTab('csv');
              setError('');
            }}
          >
            Import Bank CSV
          </button>
          <button
            type="button"
            className={tab === 'manual' ? 'active' : ''}
            onClick={() => {
              setTab('manual');
              setError('');
            }}
          >
            Add One Manually
          </button>
        </div>

        {error && <div className="form-error">{error}</div>}

        {tab === 'csv' ? (
          <label className="upload-dropzone">
            <Upload size={26} />
            <div className="upload-title">Choose a bank CSV file</div>
            <div className="upload-hint">
              Works with any CSV containing Date, Amount, and Description columns.
              Duplicates are automatically skipped.
            </div>
            <input type="file" accept=".csv,text/csv" onChange={handleFile} hidden />
          </label>
        ) : (
          <form className="manual-form" onSubmit={handleManualSubmit}>
            <div className="segmented small">
              <button
                type="button"
                className={type === 'expense' ? 'active' : ''}
                onClick={() => setType('expense')}
              >
                Spending
              </button>
              <button
                type="button"
                className={type === 'income' ? 'active' : ''}
                onClick={() => setType('income')}
              >
                Income
              </button>
            </div>
            <input
              type="text"
              className="form-input"
              placeholder="Store or description (e.g. Smith's)"
              value={merchant}
              onChange={(e) => setMerchant(e.target.value)}
            />
            <div className="form-row">
              <input
                type="number"
                step="0.01"
                inputMode="decimal"
                className="form-input"
                placeholder="Amount ($)"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              <input
                type="date"
                className="form-input"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            <button type="submit" className="primary-btn">
              Add to Swipe Queue
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
