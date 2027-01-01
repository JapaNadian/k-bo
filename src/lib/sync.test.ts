import { describe, expect, it } from 'vitest';
import {
  applySplit,
  applySyncBatch,
  buildCheckingTsv,
  createEmptySyncState,
  parseBankCsv,
  plaidAmountToCents,
  splitTransaction,
  toCheckingRow,
} from './sync';
import { findCategoryByLabel } from '../data/categories';

describe('Plaid sync normalization & idempotency', () => {
  it('flips Plaid sign convention so outflows are negative in Checking', () => {
    expect(plaidAmountToCents(42.5)).toBe(-4250);
    expect(plaidAmountToCents(-2061.31)).toBe(206131);
  });

  it('deduplicates replayed batches without duplicating rows', () => {
    const batch = {
      next_cursor: 'c1',
      added: [
        {
          transaction_id: 'txn_123',
          account_id: 'acc_1',
          amount: 42.5,
          date: '2026-12-20',
          name: 'GOOD EARTH FOODS',
          pending: false,
        },
      ],
      modified: [],
      removed: [],
    };

    const first = applySyncBatch(createEmptySyncState(), batch, 'plaid', '2026-12-20T10:00:00Z');
    const second = applySyncBatch(first, batch, 'plaid', '2026-12-20T11:00:00Z');

    expect(Object.keys(second.transactions)).toHaveLength(1);
    expect(second.cursor).toBe('c1');
    expect(second.transactions['txn_123'].amountCents).toBe(-4250);
  });

  it('replaces pending transaction with posted transaction and preserves user categorization', () => {
    const pendingState = applySyncBatch(
      createEmptySyncState(),
      {
        next_cursor: 'c1',
        added: [
          {
            transaction_id: 'txn_pending_1',
            account_id: 'acc_1',
            amount: 100.0,
            date: '2026-12-19',
            name: 'COSTCO WHSE',
            pending: true,
          },
        ],
        modified: [],
        removed: [],
      },
      'plaid',
      '2026-12-19T12:00:00Z'
    );

    const groceries = findCategoryByLabel('Food-Groceries')!;
    pendingState.transactions['txn_pending_1'] = {
      ...pendingState.transactions['txn_pending_1'],
      reviewStatus: 'categorized',
      categoryId: groceries.id,
      note: 'weekly groceries',
    };

    const postedState = applySyncBatch(
      pendingState,
      {
        next_cursor: 'c2',
        added: [
          {
            transaction_id: 'txn_posted_1',
            pending_transaction_id: 'txn_pending_1',
            account_id: 'acc_1',
            amount: 103.25,
            date: '2026-12-20',
            name: 'COSTCO WHSE #0487',
            pending: false,
          },
        ],
        modified: [],
        removed: [],
      },
      'plaid',
      '2026-12-20T12:00:00Z'
    );

    expect(Object.keys(postedState.transactions)).toEqual(['txn_posted_1']);
    const posted = postedState.transactions['txn_posted_1'];
    expect(posted.status).toBe('posted');
    expect(posted.amountCents).toBe(-10325);
    expect(posted.reviewStatus).toBe('categorized');
    expect(posted.categoryId).toBe(groceries.id);
    expect(posted.note).toBe('weekly groceries');
  });

  it('marks removed transactions so they are excluded from Checking export', () => {
    const state1 = applySyncBatch(
      createEmptySyncState(),
      {
        next_cursor: 'c1',
        added: [
          {
            transaction_id: 'txn_rm_1',
            account_id: 'acc_1',
            amount: 19.99,
            date: '2026-12-18',
            name: 'AMAZON REFUNDABLE',
            pending: false,
          },
        ],
        modified: [],
        removed: [],
      },
      'plaid'
    );

    const cat = findCategoryByLabel('Entertainment/Misc.')!;
    state1.transactions['txn_rm_1'].reviewStatus = 'categorized';
    state1.transactions['txn_rm_1'].categoryId = cat.id;

    const state2 = applySyncBatch(
      state1,
      {
        next_cursor: 'c2',
        added: [],
        modified: [],
        removed: [{ transaction_id: 'txn_rm_1' }],
      },
      'plaid'
    );

    expect(state2.transactions['txn_rm_1'].status).toBe('removed');
    const tsv = buildCheckingTsv(Object.values(state2.transactions));
    expect(tsv.split('\n')).toHaveLength(1); // Header only
  });

  it('maps categorized transactions to exact Checking tab columns', () => {
    const state = applySyncBatch(
      createEmptySyncState(),
      {
        next_cursor: 'c1',
        added: [
          {
            transaction_id: 'txn_groc',
            account_id: 'acc_1',
            amount: 55.2,
            date: '2026-12-21',
            name: 'GOOD EARTH FOODS',
            pending: false,
          },
        ],
        modified: [],
        removed: [],
      },
      'plaid'
    );

    const groceries = findCategoryByLabel('Food-Groceries')!;
    const row = toCheckingRow({
      ...state.transactions['txn_groc'],
      categoryId: groceries.id,
      reviewStatus: 'categorized',
      note: 'Dinner prep',
    });

    expect(row.variableExpense).toBe('Food-Groceries');
    expect(row.fixedExpense).toBe('');
    expect(row.income).toBe('');
    expect(row.month).toBe(12);
    expect(row.year).toBe(2026);
    expect(row.date).toBe('2026-12-21');
    expect(row.amount).toBe('-55.20');
    expect(row.description).toBe('Dinner prep — GOOD EARTH FOODS');
  });

  it('parses bank CSV lines into normalized Plaid-compatible records', () => {
    const csv = `Date,Amount,Description
12/20/2026,-45.10,"GOOD EARTH FOODS"
12/21/2026,1200.00,"PAYROLL DEPOSIT"`;

    const parsed = parseBankCsv(csv);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].date).toBe('2026-12-20');
    expect(parsed[0].amount).toBe(45.1); // Plaid positive outflow
    expect(parsed[1].amount).toBe(-1200); // Plaid negative inflow
  });
});

describe('splitting a transaction into multiple records', () => {
  const groceries = findCategoryByLabel('Food-Groceries')!;
  const household = findCategoryByLabel('Misc. Home/Personal')!;

  function groceryTxn() {
    const state = applySyncBatch(createEmptySyncState(), {
      next_cursor: 'c1',
      added: [
        {
          transaction_id: 'txn_split_1',
          account_id: 'acc_1',
          amount: 84.37,
          date: '2026-12-21',
          name: 'GOOD EARTH FOODS',
          pending: false,
        },
      ],
      modified: [],
      removed: [],
    });
    return state.transactions['txn_split_1'];
  }

  it('replaces the original with categorized parts that sum to the original', () => {
    const parts = splitTransaction(groceryTxn(), [
      { amountCents: -6000, categoryId: groceries.id, note: 'food' },
      { amountCents: -2437, categoryId: household.id, note: 'paper towels' },
    ]);

    expect(parts).toHaveLength(2);
    expect(parts[0].externalId).toBe('txn_split_1::split:1');
    expect(parts[1].externalId).toBe('txn_split_1::split:2');
    expect(parts[0].amountCents + parts[1].amountCents).toBe(-8437);
    expect(parts.every((p) => p.reviewStatus === 'categorized')).toBe(true);
    expect(parts[1].categoryId).toBe(household.id);
    expect(parts[1].note).toBe('paper towels');
    // Inherited identity for sheet export / traceability
    expect(parts[0].merchant).toBe('GOOD EARTH FOODS');
    expect(parts[0].date).toBe('2026-12-21');
  });

  it('applySplit removes the parent from state and exports one Checking row per part', () => {
    const state = applySyncBatch(createEmptySyncState(), {
      next_cursor: 'c1',
      added: [
        {
          transaction_id: 'txn_split_1',
          account_id: 'acc_1',
          amount: 84.37,
          date: '2026-12-21',
          name: 'GOOD EARTH FOODS',
          pending: false,
        },
      ],
      modified: [],
      removed: [],
    });

    const split = applySplit(state, 'txn_split_1', [
      { amountCents: -6000, categoryId: groceries.id },
      { amountCents: -2437, categoryId: household.id },
    ]);

    expect(split.transactions['txn_split_1']).toBeUndefined();
    expect(Object.keys(split.transactions)).toHaveLength(2);

    const tsv = buildCheckingTsv(Object.values(split.transactions));
    const lines = tsv.split('\n');
    expect(lines).toHaveLength(3); // header + 2 part rows
    expect(lines[1]).toContain('Food-Groceries');
    expect(lines[1]).toContain('-60.00');
    expect(lines[2]).toContain('Misc. Home/Personal');
    expect(lines[2]).toContain('-24.37');
  });

  it('rejects splits that do not add up to the original amount', () => {
    expect(() =>
      splitTransaction(groceryTxn(), [
        { amountCents: -6000, categoryId: groceries.id },
        { amountCents: -2000, categoryId: household.id },
      ])
    ).toThrow(/add up/);
  });

  it('rejects fewer than 2 parts, unknown categories, and wrong-sign parts', () => {
    const txn = groceryTxn();
    expect(() => splitTransaction(txn, [{ amountCents: -8437, categoryId: groceries.id }])).toThrow(
      /at least 2/
    );
    expect(() =>
      splitTransaction(txn, [
        { amountCents: -6000, categoryId: 'nope' },
        { amountCents: -2437, categoryId: household.id },
      ])
    ).toThrow(/Unknown category/);
    expect(() =>
      splitTransaction(txn, [
        { amountCents: -9000, categoryId: groceries.id },
        { amountCents: 563, categoryId: household.id },
      ])
    ).toThrow(/sign/);
  });

  it('rejects splitting a pending transaction (posted amount may differ)', () => {
    const pending = { ...groceryTxn(), status: 'pending' as const };
    expect(() =>
      splitTransaction(pending, [
        { amountCents: -6000, categoryId: groceries.id },
        { amountCents: -2437, categoryId: household.id },
      ])
    ).toThrow(/Pending/);
  });
});
