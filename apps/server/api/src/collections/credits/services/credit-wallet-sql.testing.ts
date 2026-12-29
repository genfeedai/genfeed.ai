import { runInNewContext } from 'node:vm';
import type { Row } from '@api/shared/testing/in-memory-tables';

type SqlStatement = { sql: string; values: unknown[] };

export type WalletTable = {
  findFirst: (args: Row) => Promise<Row | null>;
  updateMany: (args: Row) => Promise<unknown>;
};

/** The row the statement locks, what it sets, and when it may. */
const WALLET_UPDATE =
  /FROM "credit_balances"\s+WHERE([\s\S]+?)FOR UPDATE[\s\S]+?UPDATE "credit_balances" AS wallet\s+SET([\s\S]+?)FROM previous\s+WHERE([\s\S]+?)RETURNING/;
const NEXT_ASSIGNMENT = /,\s*(?="\w+" = )/;
const ASSIGNMENT = /^\s*"(\w+)" = ([\s\S]+)$/;

/** The few SQL forms the wallet update uses, written as JavaScript. */
const toJavaScript = (sql: string): string =>
  sql
    .replace(/\bGREATEST\(/g, 'Math.max(')
    .replace(/\bLEAST\(/g, 'Math.min(')
    .replace(/ IS NOT DISTINCT FROM /g, ' = ')
    .replace(/CURRENT_TIMESTAMP/g, 'now')
    .replace(/\bAND\b/g, '&&')
    .replace(/\bOR\b/g, '||')
    .replace(/\bTRUE\b/g, 'true')
    .replace(/\bFALSE\b/g, 'false')
    .replace(/(?:(\w+)\.)?"(\w+)"/g, (_text, from, column) =>
      from === 'previous' ? `previous.${column}` : `row.${column}`,
    )
    .replace(/(?<![<>!=])=(?!=)/g, '===');

/**
 * Runs the one raw statement that changes a wallet, as `applyDelta` wrote it:
 * its conditions decide whether the row changes and its expressions what is
 * stored. Any other statement throws.
 */
export const createWalletSql =
  (wallets: WalletTable) =>
  async ({ sql, values }: SqlStatement) => {
    let bound = 0;
    const numbered = sql.replace(/\?/g, () => `values[${bound++}]`);
    const [, target, assignments, conditions] =
      WALLET_UPDATE.exec(numbered) ?? [];
    if (!target || !assignments || !conditions)
      throw new Error(`Unsupported wallet statement: ${sql}`);

    const row = await wallets.findFirst({ where: { id: values[0] } });
    if (!row) return [];
    const previous = { id: row.id, spentBefore: row.earnedSpent };
    const evaluate = (expression: string): unknown =>
      runInNewContext(`(${toJavaScript(expression)})`, {
        now: new Date(),
        previous,
        row,
        values,
      });
    if (!evaluate(target) || !evaluate(conditions)) return [];

    const data = Object.fromEntries(
      assignments.split(NEXT_ASSIGNMENT).map((assignment) => {
        const [, column, expression] = ASSIGNMENT.exec(assignment) ?? [];
        return [column, evaluate(expression)];
      }),
    );
    await wallets.updateMany({ data, where: { id: row.id } });
    return [
      { spentAfter: data.earnedSpent, spentBefore: previous.spentBefore },
    ];
  };
