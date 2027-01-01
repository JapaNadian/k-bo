import type { PlaidSyncBatch } from '../types';

/**
 * Realistic sample Plaid `/transactions/sync` batch modeled after `Master - Budget`.
 * Remember: Plaid sends spending as POSITIVE amounts and income as NEGATIVE amounts.
 * Our normalizer flips the sign to match the `Checking` tab.
 */
export const SAMPLE_SYNC_BATCH: PlaidSyncBatch = {
  next_cursor: 'cursor_sample_001',
  added: [
    {
      transaction_id: 'txn_sample_grocery_1',
      account_id: 'acc_checking_1',
      amount: 84.37,
      date: '2026-12-21',
      name: 'GOOD EARTH FOODS OREM UT',
      merchant_name: 'Good Earth Foods',
      pending: false,
    },
    {
      transaction_id: 'txn_sample_costco_1',
      account_id: 'acc_checking_1',
      amount: 146.92,
      date: '2026-12-20',
      name: 'COSTCO WHSE #0487 OREM UT',
      merchant_name: 'Costco',
      pending: true,
    },
    {
      transaction_id: 'txn_sample_amazon_1',
      account_id: 'acc_checking_1',
      amount: 39.99,
      date: '2026-12-20',
      name: 'AMAZON MKTPL*8K2PL Amzn.com/bill WA',
      merchant_name: 'Amazon',
      pending: false,
    },
    {
      transaction_id: 'txn_sample_gas_1',
      account_id: 'acc_checking_1',
      amount: 41.25,
      date: '2026-12-19',
      name: 'MAVERIK #512 OREM UT',
      merchant_name: 'Maverik',
      pending: false,
    },
    {
      transaction_id: 'txn_sample_food_1',
      account_id: 'acc_checking_1',
      amount: 28.4,
      date: '2026-12-18',
      name: 'CHIPOTLE 1932 OREM UT',
      merchant_name: 'Chipotle',
      pending: false,
    },
    {
      transaction_id: 'txn_sample_internet_1',
      account_id: 'acc_checking_1',
      amount: 30.0,
      date: '2026-12-17',
      name: 'UTOPIA FIBER DEBITS',
      merchant_name: 'Utopia Fiber',
      pending: false,
    },
    {
      transaction_id: 'txn_sample_paycheck_1',
      account_id: 'acc_checking_1',
      amount: -1030.65,
      date: '2026-12-15',
      name: 'PAYROLL DIRECT DEP',
      merchant_name: 'Payroll Deposit',
      pending: false,
    },
  ],
  modified: [],
  removed: [],
};
