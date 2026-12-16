import {
  facesOf,
  type DiceBatch,
  type DiceRollDoc,
  type DiceVisibility,
  type ChannelFields,
} from "../sdk/index.js";
import { customDice, parseDamage, rollDamage } from "./dice.js";
import { randomLuck, randomSet, rollPercentile, statKeys } from "./rules.js";

// CoC7 asks the platform dice service for plain dice and reads them by its own rules. Bonus and
// penalty dice are extra tens dice, never platform syntax. Every function here rolls into a
// batch; the caller stores `batch.drafts` with the write that uses the result, then settles it.

/**
 * Where a roll is recorded: the scenario (or null outside one), who rolled, who may read it, and
 * the channel it was made in, if that is not the whole table.
 */
export type CocRollContext = {
  tableId: string | null;
  actorId: string;
  visibility: DiceVisibility;
} & ChannelFields;
type Rolled<T> = { result: T; records: DiceRollDoc[] };

const roll = (batch: DiceBatch, context: CocRollContext, expression: string, purpose: string) =>
  batch.roll({ ...context, expression, purpose });

/** A d10 face of 10 reads as the digit 0, so units and tens are uniform from 0 to 9. */
function digits(record: DiceRollDoc) {
  const die = facesOf(record);
  return (max: number) => {
    if (max !== 10) throw new Error("Percentile dice read only d10 digits.");
    return die(10) % 10;
  };
}

/** One units die, then one tens die per candidate (1 + bonus or penalty dice). */
export function percentile(
  batch: DiceBatch,
  context: CocRollContext,
  target: number,
  difficulty: Parameters<typeof rollPercentile>[1],
  bonus: number,
  purpose: string,
): Rolled<ReturnType<typeof rollPercentile>> {
  const record = roll(batch, context, `1d10+${Math.abs(bonus) + 1}d10`, purpose);
  return {
    result: rollPercentile(target, difficulty, bonus, digits(record)),
    records: [record],
  };
}

/** Rolls only the dice the damage mode actually rolls; maximum damage rolls none. */
export function damage(
  batch: DiceBatch,
  context: CocRollContext,
  expression: string,
  damageBonus: string,
  mode: Parameters<typeof rollDamage>[3],
  purpose: string,
): Rolled<ReturnType<typeof rollDamage>> {
  const rolled = parseDamage(expression, damageBonus).filter(
    (t) => t.count && !(mode === "maximum" || (mode === "impale" && t.db)),
  );
  // A damage formula can expand past the platform's ten terms per roll; split it in order.
  const records: DiceRollDoc[] = [];
  for (let i = 0; i < rolled.length; i += 10)
    records.push(
      roll(
        batch,
        context,
        rolled
          .slice(i, i + 10)
          .map((t, j) => (t.sign < 0 ? "-" : j ? "+" : "") + `${t.count}d${t.sides}`)
          .join(""),
        purpose,
      ),
    );
  return { result: rollDamage(expression, damageBonus, facesOf(...records), mode), records };
}

export function custom(
  batch: DiceBatch,
  context: CocRollContext,
  count: number,
  sides: number,
  purpose: string,
): Rolled<ReturnType<typeof customDice>> {
  const record = roll(batch, context, `${count}d${sides}`, purpose);
  return { result: customDice(count, sides, facesOf(record)), records: [record] };
}

/** One record per set of eight attributes (3D6 or 2D6+6 each, in sheet order). */
export function attributeSet(batch: DiceBatch, context: CocRollContext) {
  const expression = statKeys
    .map((k) => (k === "SIZ" || k === "INT" || k === "EDU" ? "2d6" : "3d6"))
    .join("+");
  const die = facesOf(roll(batch, context, expression, "属性组"));
  return randomSet(() => die(6));
}

export function luck(batch: DiceBatch, context: CocRollContext) {
  const die = facesOf(roll(batch, context, "3d6", "幸运"));
  return randomLuck(() => die(6));
}

/** For rules that decide the next die from the last one: each die is its own record. */
export function dieByDie(batch: DiceBatch, context: CocRollContext, purpose: string) {
  return (sides: number) => roll(batch, context, `1d${sides}`, purpose).terms[0].faces[0];
}

/**
 * A free roll in the scenario chat. It keeps the shape of the module's own custom dice
 * (`kind: "custom"`, count, sides, results, total, expression), which every existing client
 * already renders: all faces in order, the total and the expression. The extra fields tell newer
 * clients which dice count (`terms[].kept`), the constant part (`modifier`) and the platform
 * record. `sides` is 0 when the dice are not all the same size.
 */
export function freeRollMessage(record: DiceRollDoc) {
  const results = record.terms.flatMap((t) => t.faces);
  const sizes = new Set(record.terms.map((t) => t.sides));
  return {
    kind: "custom" as const,
    count: results.length,
    sides: sizes.size === 1 ? record.terms[0].sides : 0,
    results,
    total: record.total,
    expression: record.expression,
    diceRollId: record._id,
    terms: record.terms,
    modifier: record.modifier,
    purpose: record.purpose,
  };
}
