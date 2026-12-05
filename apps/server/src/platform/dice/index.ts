// The platform dice service. Modules receive a `ModuleDice` handle when they register and never
// write `diceRolls` themselves.
export {
  diceLimits,
  parseDiceExpression,
  rollExpression,
  DiceExpressionError,
  type DiceTerm,
  type DiceOutcome,
  type DieSource,
} from "./expression.js";
export {
  createDiceService,
  diceRollView,
  diceVisibilities,
  facesOf,
  type DiceService,
  type DiceVisibility,
  type DiceRollDoc,
  type DiceAdjustmentDoc,
  type DiceBatch,
  type DiceModuleOptions,
  type DiceTableAccess,
  type TableLogReader,
  type ModuleDice,
  type ModuleDiceActorStats,
  type RollRequest,
  type AdjustRequest,
} from "./service.js";
export { registerDiceRoutes, freeRollSchema, diceRequestSchemas } from "./routes.js";
