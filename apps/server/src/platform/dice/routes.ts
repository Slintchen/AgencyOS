import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ApiError } from "../errors.js";
import { sceneIdSchema, type SceneChat } from "../scene-chat.js";
import { diceLimits, DiceExpressionError, parseDiceExpression } from "./expression.js";
import { diceVisibilities, diceRollView, type DiceService } from "./service.js";

export const freeRollSchema = z
  .object({
    expression: z.string().trim().min(1).max(diceLimits.maxLength),
    tableId: z.uuid(),
    purpose: z.string().trim().max(500).default(""),
    visibility: z.enum(diceVisibilities),
    // Rolls in the channel of this scene of the table's map, instead of for the whole table.
    scene: sceneIdSchema.optional(),
  })
  .strict();

export const diceRequestSchemas = { "POST /dice/rolls": freeRollSchema };

export function registerDiceRoutes(
  app: FastifyInstance,
  dice: DiceService,
  scenes: () => Pick<SceneChat, "tag">,
) {
  // A free roll belongs to a table the caller plays at, and only when that table's module allows
  // free rolls. Rules checks are never free rolls: modules make those on the server.
  app.post("/api/v1/dice/rolls", async (req, reply) => {
    const body = freeRollSchema.parse(req.body);
    try {
      parseDiceExpression(body.expression);
    } catch (error) {
      if (error instanceof DiceExpressionError)
        throw new ApiError(400, "DICE_EXPRESSION", error.message);
      throw error;
    }
    const table = await dice.findTable(body.tableId, req.user);
    if (!table || !(table.access.member || table.access.host))
      throw new ApiError(404, "DICE_TABLE_NOT_FOUND", "没有找到你参与的这张桌。");
    if (!table.module.freeRolls)
      throw new ApiError(403, "DICE_FREE_ROLLS_DISABLED", "这张桌所属的规则不开放自由掷骰。");
    const closed = () =>
      new ApiError(409, "DICE_TABLE_NOT_ACTIVE", "这张桌尚未开始或已经结束，不能掷骰。");
    if (!table.access.active) throw closed();
    const roll = await dice.freeRoll(
      table.module,
      {
        tableId: body.tableId,
        actorId: req.user.id,
        expression: body.expression,
        purpose: body.purpose,
        visibility: body.visibility,
        ...(await scenes().tag(body.tableId, req.user, body.scene)),
      },
      req,
    );
    // The module refused the roll and nothing was recorded: the table ended after the check
    // above, or the roller no longer plays or hosts there (a host grant moved the table).
    if (!roll) {
      const now = await dice.findTable(body.tableId, req.user);
      if (!now || !(now.access.member || now.access.host))
        throw new ApiError(404, "DICE_TABLE_NOT_FOUND", "没有找到你参与的这张桌。");
      throw closed();
    }
    return reply.code(201).send({ data: diceRollView(roll) });
  });
  app.get("/api/v1/dice/rolls/:id", async (req) => {
    const params = z.object({ id: z.uuid() }).safeParse(req.params);
    const found = params.success ? await dice.read(params.data.id, req.user) : null;
    if (!found)
      throw new ApiError(404, "DICE_ROLL_NOT_FOUND", "没有找到这条掷骰记录，或你无权查看。");
    return { data: found };
  });
}
