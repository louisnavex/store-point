'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import type { IronSession } from 'iron-session';
import { activeRolesFor, requireUser } from '@/lib/auth/guards';
import type { SessionData } from '@/lib/auth/session';
import { can, Permission } from '@/lib/rbac';
import type { Role } from '@/lib/types';
import { financeRepo } from '@/lib/db/repositories/finance.repo';
import { FINANCE_ACCOUNT_KINDS, FINANCE_EXPENSE_CATEGORIES, FINANCE_MONEY_IN_CATEGORIES } from '@/lib/finance-meta';

type ActionResult = { ok: true } | { error: string };

const accountKindSchema = z.enum(
  FINANCE_ACCOUNT_KINDS.map((kind) => kind.value) as [string, ...string[]],
);
const paymentMethodSchema = z.enum(['cash', 'mobile', 'card', 'other']);
const expenseCategorySchema = z.enum(
  FINANCE_EXPENSE_CATEGORIES.map((category) => category.value) as [string, ...string[]],
);
const moneyInCategorySchema = z.enum(
  FINANCE_MONEY_IN_CATEGORIES.map((category) => category.value) as [string, ...string[]],
);

async function authorize(
  storeId: string,
  permission: (typeof Permission)[keyof typeof Permission],
): Promise<{ error: string } | { session: IronSession<SessionData>; roles: Role[] }> {
  const session = await requireUser();
  if (!session.userId) return { error: 'Unauthorized' as const };
  if (!session.activeStoreId || session.activeStoreId !== storeId) {
    return { error: 'Not allowed for this store.' as const };
  }
  const roles = await activeRolesFor(session, storeId);
  if (!roles) return { error: 'Not a member of this store.' as const };
  if (!can(roles, permission)) return { error: 'You do not have permission for this finance action.' as const };
  return { session, roles };
}

function refreshFinance(accountId?: string) {
  revalidatePath('/finance');
  revalidatePath('/dashboard');
  if (accountId) revalidatePath(`/finance/accounts/${accountId}`);
}

const dateSchema = z
  .string()
  .trim()
  .optional()
  .transform((value, ctx) => {
    if (!value) return undefined;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid date.' });
      return z.NEVER;
    }
    return date.toISOString();
  });

export async function createFinanceAccount(
  storeId: string,
  input: {
    name: string;
    kind: string;
    provider?: string;
    accountRef?: string;
    note?: string;
    openingBalanceCents?: number;
    paymentMethod?: string | null;
  },
): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.FinanceAccountsManage);
  if ('error' in auth) return { error: auth.error };
  const parsed = z
    .object({
      name: z.string().trim().min(2, 'Account name is too short.').max(80),
      kind: accountKindSchema,
      provider: z.string().max(80).optional().default(''),
      accountRef: z.string().max(80).optional().default(''),
      note: z.string().max(300).optional().default(''),
      openingBalanceCents: z.coerce.number().int().nonnegative().optional().default(0),
      paymentMethod: paymentMethodSchema.nullable().optional(),
    })
    .safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    const account = financeRepo.createAccount({
      storeId,
      actorId: auth.session.userId!,
      name: parsed.data.name,
      kind: parsed.data.kind as (typeof FINANCE_ACCOUNT_KINDS)[number]['value'],
      provider: parsed.data.provider,
      accountRef: parsed.data.accountRef,
      note: parsed.data.note,
      openingBalanceCents: parsed.data.openingBalanceCents,
      paymentMethod: (parsed.data.paymentMethod as 'cash' | 'mobile' | 'card' | 'other' | null | undefined) ?? null,
    });
    refreshFinance(account.id);
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function updateFinanceAccount(
  storeId: string,
  input: {
    accountId: string;
    name: string;
    kind: string;
    provider?: string;
    accountRef?: string;
    note?: string;
  },
): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.FinanceAccountsManage);
  if ('error' in auth) return { error: auth.error };
  const parsed = z
    .object({
      accountId: z.string().min(1),
      name: z.string().trim().min(2, 'Account name is too short.').max(80),
      kind: accountKindSchema,
      provider: z.string().max(80).optional().default(''),
      accountRef: z.string().max(80).optional().default(''),
      note: z.string().max(300).optional().default(''),
    })
    .safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    financeRepo.updateAccount({
      storeId,
      actorId: auth.session.userId!,
      accountId: parsed.data.accountId,
      name: parsed.data.name,
      kind: parsed.data.kind as (typeof FINANCE_ACCOUNT_KINDS)[number]['value'],
      provider: parsed.data.provider,
      accountRef: parsed.data.accountRef,
      note: parsed.data.note,
    });
    refreshFinance(parsed.data.accountId);
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function archiveFinanceAccount(storeId: string, accountId: string): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.FinanceAccountsManage);
  if ('error' in auth) return { error: auth.error };
  const parsed = z.string().min(1).safeParse(accountId);
  if (!parsed.success) return { error: 'Missing account.' };
  try {
    financeRepo.archiveAccount({ storeId, actorId: auth.session.userId!, accountId: parsed.data });
    refreshFinance(parsed.data);
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function setFinancePaymentMapping(
  storeId: string,
  method: string,
  accountId: string,
): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.FinanceAccountsManage);
  if ('error' in auth) return { error: auth.error };
  const parsed = z
    .object({ method: paymentMethodSchema, accountId: z.string().min(1) })
    .safeParse({ method, accountId });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    financeRepo.setPaymentMapping({
      storeId,
      actorId: auth.session.userId!,
      method: parsed.data.method,
      accountId: parsed.data.accountId,
    });
    refreshFinance(parsed.data.accountId);
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function recordFinanceExpense(
  storeId: string,
  input: {
    accountId: string;
    amountCents: number;
    category: string;
    description: string;
    occurredAt?: string;
    restockLines?: Array<{ productId: string; qty: number; unitCostCents: number }>;
  },
): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.FinanceTransactionWrite);
  if ('error' in auth) return { error: auth.error };
  const parsed = z
    .object({
      accountId: z.string().min(1),
      amountCents: z.coerce.number().int().positive('Enter an amount greater than zero.'),
      category: expenseCategorySchema,
      description: z.string().trim().min(2, 'Add a short description.').max(240),
      occurredAt: dateSchema,
      restockLines: z
        .array(
          z.object({
            productId: z.string().min(1),
            qty: z.coerce.number().int().positive(),
            unitCostCents: z.coerce.number().int().nonnegative(),
          }),
        )
        .max(30)
        .optional(),
    })
    .safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    financeRepo.recordExpense({
      storeId,
      actorId: auth.session.userId!,
      accountId: parsed.data.accountId,
      amountCents: parsed.data.amountCents,
      category: parsed.data.category,
      description: parsed.data.description,
      occurredAt: parsed.data.occurredAt,
      restockLines: parsed.data.restockLines,
    });
    refreshFinance(parsed.data.accountId);
    if (parsed.data.restockLines?.length) revalidatePath('/products');
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function recordFinanceMoneyIn(
  storeId: string,
  input: {
    accountId: string;
    amountCents: number;
    category: string;
    description: string;
    occurredAt?: string;
  },
): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.FinanceTransactionWrite);
  if ('error' in auth) return { error: auth.error };
  const parsed = z
    .object({
      accountId: z.string().min(1),
      amountCents: z.coerce.number().int().positive('Enter an amount greater than zero.'),
      category: moneyInCategorySchema,
      description: z.string().trim().min(2, 'Add a short description.').max(240),
      occurredAt: dateSchema,
    })
    .safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    financeRepo.recordMoneyIn({
      storeId,
      actorId: auth.session.userId!,
      accountId: parsed.data.accountId,
      amountCents: parsed.data.amountCents,
      category: parsed.data.category,
      description: parsed.data.description,
      occurredAt: parsed.data.occurredAt,
    });
    refreshFinance(parsed.data.accountId);
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function recordFinanceTransfer(
  storeId: string,
  input: {
    fromAccountId: string;
    toAccountId: string;
    amountCents: number;
    description: string;
    occurredAt?: string;
  },
): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.FinanceTransfer);
  if ('error' in auth) return { error: auth.error };
  const parsed = z
    .object({
      fromAccountId: z.string().min(1),
      toAccountId: z.string().min(1),
      amountCents: z.coerce.number().int().positive('Enter a transfer amount greater than zero.'),
      description: z.string().trim().max(240).optional().default(''),
      occurredAt: dateSchema,
    })
    .safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  if (parsed.data.fromAccountId === parsed.data.toAccountId) {
    return { error: 'Choose two different accounts.' };
  }
  try {
    financeRepo.recordTransfer({
      storeId,
      actorId: auth.session.userId!,
      fromAccountId: parsed.data.fromAccountId,
      toAccountId: parsed.data.toAccountId,
      amountCents: parsed.data.amountCents,
      description: parsed.data.description,
      occurredAt: parsed.data.occurredAt,
    });
    refreshFinance();
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function recordFinanceReconciliation(
  storeId: string,
  input: { accountId: string; countedCents: number; note?: string },
): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.FinanceReconcile);
  if ('error' in auth) return { error: auth.error };
  const parsed = z
    .object({
      accountId: z.string().min(1),
      countedCents: z.coerce.number().int().nonnegative('Counted balance cannot be negative.'),
      note: z.string().max(300).optional().default(''),
    })
    .safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    financeRepo.reconcileAccount({
      storeId,
      actorId: auth.session.userId!,
      accountId: parsed.data.accountId,
      countedCents: parsed.data.countedCents,
      note: parsed.data.note,
    });
    refreshFinance(parsed.data.accountId);
    revalidatePath('/settings/audit');
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function reverseFinanceTransaction(
  storeId: string,
  input: { transactionId: string; reason: string },
): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.FinanceAdjust);
  if ('error' in auth) return { error: auth.error };
  const parsed = z
    .object({
      transactionId: z.string().min(1),
      reason: z.string().trim().min(4, 'Explain why this transaction is being reversed.').max(300),
    })
    .safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    financeRepo.reverseTransaction({
      storeId,
      actorId: auth.session.userId!,
      transactionId: parsed.data.transactionId,
      reason: parsed.data.reason,
    });
    refreshFinance();
    revalidatePath('/settings/audit');
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function backfillFinanceHistory(storeId: string): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.FinanceAdjust);
  if ('error' in auth) return { error: auth.error };
  try {
    financeRepo.backfillSales({ storeId, actorId: auth.session.userId! });
    refreshFinance();
    revalidatePath('/reports/cashup');
    revalidatePath('/reports/profit');
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}
