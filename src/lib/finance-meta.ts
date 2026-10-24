// Client-safe finance metadata (labels, categories, guards). No DB imports so
// it can be shared by server pages, server actions, and client dialogs.
import type {
  FinanceAccountKind,
  FinanceTransactionType,
  PaymentMethod,
} from './types';

export const FINANCE_ACCOUNT_KINDS: Array<{
  value: FinanceAccountKind;
  label: string;
  description: string;
}> = [
  { value: 'cash', label: 'Cash drawer / till', description: 'Physical cash held on site.' },
  { value: 'bank', label: 'Bank account', description: 'Business current or savings bank account.' },
  { value: 'mobile', label: 'Mobile money / online POS', description: 'Mobile-money wallet or online payment processor.' },
  { value: 'card', label: 'Card terminal', description: 'Card acquirer / terminal settlement account.' },
  { value: 'savings', label: 'Reserve / savings', description: 'Money set aside for restocking or emergencies.' },
  { value: 'other', label: 'Other account', description: 'Any other place store money is held.' },
];

export const FINANCE_ACCOUNT_KIND_LABEL: Record<FinanceAccountKind, string> =
  Object.fromEntries(FINANCE_ACCOUNT_KINDS.map((k) => [k.value, k.label])) as Record<
    FinanceAccountKind,
    string
  >;

export const PAYMENT_METHODS: Array<{ value: PaymentMethod; label: string }> = [
  { value: 'cash', label: 'Cash' },
  { value: 'mobile', label: 'Mobile money' },
  { value: 'card', label: 'Card' },
  { value: 'other', label: 'Other' },
];

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: 'Cash',
  mobile: 'Mobile money',
  card: 'Card',
  other: 'Other',
};

export const FINANCE_EXPENSE_CATEGORIES: Array<{
  value: string;
  label: string;
  hint?: string;
}> = [
  { value: 'restock', label: 'Stock / goods restocking', hint: 'Can add the purchased units to inventory atomically.' },
  { value: 'rent', label: 'Rent' },
  { value: 'utilities', label: 'Utilities (power, water, internet)' },
  { value: 'salaries', label: 'Salaries & wages' },
  { value: 'transport', label: 'Transport & logistics' },
  { value: 'marketing', label: 'Marketing' },
  { value: 'maintenance', label: 'Repairs & maintenance' },
  { value: 'tax', label: 'Taxes & levies' },
  { value: 'bank_fees', label: 'Bank & transfer fees' },
  { value: 'owner_withdrawal', label: 'Owner withdrawal / draw' },
  { value: 'other', label: 'Other expense' },
];

export const FINANCE_EXPENSE_CATEGORY_LABEL: Record<string, string> = Object.fromEntries(
  FINANCE_EXPENSE_CATEGORIES.map((c) => [c.value, c.label]),
);

export const FINANCE_MONEY_IN_CATEGORIES: Array<{ value: string; label: string }> = [
  { value: 'capital', label: 'Capital injection / owner funding' },
  { value: 'loan', label: 'Loan received' },
  { value: 'refund_received', label: 'Refund received from supplier' },
  { value: 'other_income', label: 'Other income' },
];

export const FINANCE_MONEY_IN_CATEGORY_LABEL: Record<string, string> = Object.fromEntries(
  FINANCE_MONEY_IN_CATEGORIES.map((c) => [c.value, c.label]),
);

/** Categories posted by system workflows, not shown in the manual entry picker. */
export const FINANCE_SYSTEM_CATEGORY_LABEL: Record<string, string> = {
  supplier_payment: 'Supplier payment',
  sale_purge: 'Sale reversal',
};

export const FINANCE_TRANSACTION_TYPE_LABEL: Record<FinanceTransactionType, string> = {
  sale: 'Sale',
  refund: 'Refund',
  sale_purge: 'Sale reversal',
  expense: 'Expense',
  owner_draw: 'Owner draw',
  transfer: 'Transfer',
  capital: 'Money in',
  adjustment: 'Adjustment',
  opening: 'Opening balance',
  reconciliation: 'Reconciliation',
  reversal: 'Reversal',
};

/** Categories that should not be posted against a stock-in restock. */
export const CATEGORIES_REQUIRING_RESTOCK_LINES = new Set(['restock']);

export function isExpenseCategory(value: string): boolean {
  return FINANCE_EXPENSE_CATEGORIES.some((c) => c.value === value);
}

export function isMoneyInCategory(value: string): boolean {
  return FINANCE_MONEY_IN_CATEGORIES.some((c) => c.value === value);
}

export function financeCategoryLabel(category: string): string {
  return (
    FINANCE_EXPENSE_CATEGORY_LABEL[category] ??
    FINANCE_MONEY_IN_CATEGORY_LABEL[category] ??
    FINANCE_SYSTEM_CATEGORY_LABEL[category] ??
    category.replace(/_/g, ' ')
  );
}
