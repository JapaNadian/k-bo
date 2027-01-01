import type { BudgetBucket, CategoryItem } from '../types';

export const BUCKET_META: Record<
  BudgetBucket,
  { label: string; shortLabel: string; color: string; bg: string }
> = {
  'V-Expense': {
    label: 'Variable Expenses',
    shortLabel: 'Variable',
    color: '#c2410c',
    bg: '#ffedd5',
  },
  'F-Expense': {
    label: 'Fixed Expenses',
    shortLabel: 'Fixed',
    color: '#1d4ed8',
    bg: '#dbeafe',
  },
  Income: {
    label: 'Income',
    shortLabel: 'Income',
    color: '#047857',
    bg: '#d1fae5',
  },
  Debt: {
    label: 'Debt',
    shortLabel: 'Debt',
    color: '#7c2d12',
    bg: '#fee2e2',
  },
  Savings: {
    label: 'Savings',
    shortLabel: 'Savings',
    color: '#6d28d9',
    bg: '#ede9fe',
  },
};

export const BUCKET_ORDER: BudgetBucket[] = [
  'V-Expense',
  'F-Expense',
  'Income',
  'Debt',
  'Savings',
];

function makeId(bucket: BudgetBucket, name: string): string {
  return `${bucket.toLowerCase()}:${name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')}`;
}

function buildGroup(bucket: BudgetBucket, names: string[]): CategoryItem[] {
  return names.map((name) => ({
    id: makeId(bucket, name),
    label: name === 'Other - Variable Expensese' ? 'Other - Variable Expenses' : name,
    sheetValue: name,
    bucket,
    bucketLabel: BUCKET_META[bucket].label,
  }));
}

/**
 * Exact categories pulled from the `key` tab of `Master - Budget`
 * (`Variable Expensese` spelling preserved in `sheetValue` for exact sheet rollups).
 */
export const CATEGORIES: CategoryItem[] = [
  ...buildGroup('V-Expense', [
    'Food-Groceries',
    'Food-Eating Out',
    'Fuel/Tolls',
    'Entertainment/Misc.',
    'Misc. Home/Personal',
    'Gifts',
    'Clothes',
    'Cash Withdrawals',
    'Haircuts, Nails, Waxes, Etc.',
    'Alcohol/Cigarettes/Other',
    'Dry Cleaning',
    'Functions',
    'Travel/Vacations',
    'Loans to Friends & Family',
    'Money to Current Business',
    'Other - Variable Expensese',
  ]),
  ...buildGroup('F-Expense', [
    'Tithing',
    'Rent/Mortgage',
    'Property Tax',
    'Renters/Home Insurance',
    'Internet',
    'Cable/Satellite',
    'Electric',
    'Gas',
    'Water',
    'Trash',
    'Alarm',
    'Cell Phone(s)',
    'Car Insurance',
    'Car Registration',
    'Auto Maintenance',
    'Life Insurance',
    'Health Insurance',
    'Doctor Visits (all)',
    'Medications',
    'Subscriptions',
    'Tuition (self)',
    "Kids' Tuition/Daycare",
    'Diapers/Wipes',
    'Uniforms',
    'School Supplies & Toys',
    'Charitable Donations',
    'Gym Membership',
    'Pets (supplies, grooming, etc.)',
    'Other - Fixed Expenses',
  ]),
  ...buildGroup('Income', [
    'Monthly Income (Net) 1',
    'Monthly Income (Net) 2',
    'Commissions/Tips',
    'Cash Deposits',
    'Other Income',
  ]),
  ...buildGroup('Debt', [
    'Auto Loan 1',
    'Auto Loan 2',
    'Credit Card 1',
    'Credit Card 2',
    'Credit Card 3',
    'Student Loan',
    'Other - Debt 1',
    'Other - Debt 2',
    'Other - Debt 3',
  ]),
  ...buildGroup('Savings', ['Savings Transfer']),
];

export const CATEGORY_BY_ID: Record<string, CategoryItem> = Object.fromEntries(
  CATEGORIES.map((c) => [c.id, c])
);

export function findCategoryByLabel(label: string): CategoryItem | null {
  const normalized = label.trim().toLowerCase();
  return (
    CATEGORIES.find(
      (c) =>
        c.sheetValue.toLowerCase() === normalized ||
        c.label.toLowerCase() === normalized
    ) ?? null
  );
}

/**
 * Simple keyword-based suggestion engine so new transactions come in pre-tagged
 * (still ready for you to swipe right to approve or swipe up to re-assign).
 */
export function suggestCategoryId(description: string, amountCents: number): string | null {
  const d = description.toLowerCase();

  if (amountCents > 0) {
    if (d.includes('payroll') || d.includes('direct dep') || d.includes('gusto')) {
      return findCategoryByLabel('Monthly Income (Net) 1')?.id ?? null;
    }
    if (d.includes('tip') || d.includes('commission')) {
      return findCategoryByLabel('Commissions/Tips')?.id ?? null;
    }
    if (d.includes('atm dep') || d.includes('cash dep')) {
      return findCategoryByLabel('Cash Deposits')?.id ?? null;
    }
    return findCategoryByLabel('Other Income')?.id ?? null;
  }

  const rules: Array<[string[], string]> = [
    [['good earth', 'smiths', "smith's", 'harmon', 'costco', 'trader joe', 'kroger', 'albertsons', 'walmart', 'grocery'], 'Food-Groceries'],
    [['chipotle', 'cafe', 'restaurant', 'pizza', 'sushi', 'starbucks', 'burger', 'taco', 'bakery', 'in-n-out', 'doordash', 'ubereats'], 'Food-Eating Out'],
    [['chevron', 'fast gas', '7-eleven', 'maverik', 'shell', 'exxon', 'sinclair', 'phillips 66', 'gas station', 'toll'], 'Fuel/Tolls'],
    [['ch jesuschrist', 'tithing', 'donation'], 'Tithing'],
    [['utopia fiber', 'comcast', 'xfinity', 'internet', 'google fiber'], 'Internet'],
    [['dominion', 'enbridge', 'questar'], 'Gas'],
    [['rocky mountain power', 'electric'], 'Electric'],
    [['building bl', 'daycare', 'preschool', 'tuition'], "Kids' Tuition/Daycare"],
    [['amazon', 'netflix', 'spotify', 'apple.com', 'hulu', 'disney'], 'Entertainment/Misc.'],
    [['target', 'home depot', 'lowes', 'ikea'], 'Misc. Home/Personal'],
    [['hair', 'salon', 'barber', 'nails', 'wax'], 'Haircuts, Nails, Waxes, Etc.'],
    [['gift', 'etsy', 'hallmark'], 'Gifts'],
    [['geico', 'progressive', 'state farm', 'car ins'], 'Car Insurance'],
    [['gym', 'vassa', 'planet fitness', 'eos'], 'Gym Membership'],
    [['petco', 'petsmart', 'vet'], 'Pets (supplies, grooming, etc.)'],
    [['pharmacy', 'cvs', 'walgreens', 'rx'], 'Medications'],
    [['venmo', 'rent', 'mortgage'], 'Rent/Mortgage'],
  ];

  for (const [keywords, target] of rules) {
    if (keywords.some((kw) => d.includes(kw))) {
      return findCategoryByLabel(target)?.id ?? null;
    }
  }

  return findCategoryByLabel('Other - Variable Expensese')?.id ?? null;
}
