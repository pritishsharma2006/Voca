import type { FastifyInstance } from "fastify";
import {
  createReshare,
  getReshareById,
  deleteReshare,
} from "../data/reshare.js";

export async function reshareRoutes(app: FastifyInstance) {
  // Create reshare
  app.post("/reshares", async (request, reply) => {
    const { userId, postId } = request.body as {
      userId: number;
      postId: number;
    };

    const reshare = await createReshare(userId, postId);

    return reply.code(201).send(reshare);
  });

  // Get reshare
  app.get("/reshares/:id", async (request, reply) => {
    const { id } = request.params as { id: string };

    const reshareId = Number(id);

    if (!Number.isInteger(reshareId)) {
      return reply.code(400).send({
        error: "Invalid reshare ID",
      });
    }

    const reshare = await getReshareById(reshareId);

    if (!reshare) {
      return reply.code(404).send({
        error: "Reshare not found",
      });
    }

    return reply.code(200).send(reshare);
  });

  // Delete reshare
  app.delete("/reshares/:id", async (request, reply) => {
    const { id } = request.params as { id: string };

    const reshareId = Number(id);

    if (!Number.isInteger(reshareId)) {
      return reply.code(400).send({
        error: "Invalid reshare ID",
      });
    }

    const existing = await getReshareById(reshareId);

    if (!existing) {
      return reply.code(404).send({
        error: "Reshare not found",
      });
    }

    await deleteReshare(reshareId);

    return reply.code(204).send();
  });
}