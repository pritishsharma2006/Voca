import type { FastifyInstance } from "fastify";
import {
  createModerationAction,
  getModerationActionById,
  deleteModerationAction,
} from "../data/moderationAction.js";

export async function moderationActionRoutes(
  app: FastifyInstance
) {
  // Create moderation action
  app.post("/moderation-actions", async (request, reply) => {
    const { reportId, moderatorId, action } = request.body as {
      reportId: number;
      moderatorId: number;
      action: string;
    };

    const moderationAction = await createModerationAction(
      reportId,
      moderatorId,
      action
    );

    return reply.code(201).send(moderationAction);
  });

  // Get moderation action
  app.get("/moderation-actions/:id", async (request, reply) => {
    const { id } = request.params as { id: string };

    const actionId = Number(id);

    if (!Number.isInteger(actionId)) {
      return reply.code(400).send({
        error: "Invalid moderation action ID",
      });
    }

    const moderationAction =
      await getModerationActionById(actionId);

    if (!moderationAction) {
      return reply.code(404).send({
        error: "Moderation action not found",
      });
    }

    return reply.code(200).send(moderationAction);
  });

  // Delete moderation action
  app.delete("/moderation-actions/:id", async (request, reply) => {
    const { id } = request.params as { id: string };

    const actionId = Number(id);

    if (!Number.isInteger(actionId)) {
      return reply.code(400).send({
        error: "Invalid moderation action ID",
      });
    }

    const existing =
      await getModerationActionById(actionId);

    if (!existing) {
      return reply.code(404).send({
        error: "Moderation action not found",
      });
    }

    await deleteModerationAction(actionId);

    return reply.code(204).send();
  });
}