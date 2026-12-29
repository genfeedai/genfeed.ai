import { SetMetadata } from '@nestjs/common';

export const LOCAL_TURN_BUDGET_KEY = 'localTurnBudget';
/**
 * The steady requests a running local turn makes by itself. They have their own
 * API key budget, so following a turn never uses up the one that its tools and
 * saving its reply need.
 */
export const LocalTurnBudget = () => SetMetadata(LOCAL_TURN_BUDGET_KEY, true);
