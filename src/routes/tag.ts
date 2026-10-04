import type { FastifyInstance } from "fastify";
import {
  createTag,
  getTagById,
  updateTag,
  deleteTag,
} from "../data/tag.js";

export async function tagRoutes(app: FastifyInstance) {
  // Create tag
  app.post("/tags", async (request, reply) => {
    const { name } = request.body as {
      name: string;
    };

    const tag = await createTag(name);

    return reply.code(201).send(tag);
  });

  // Get tag
  app.get("/tags/:id", async (request, reply) => {
    const { id } = request.params as { id: string };

    const tagId = Number(id);

    if (!Number.isInteger(tagId)) {
      return reply.code(400).send({
        error: "Invalid tag ID",
      });
    }

    const tag = await getTagById(tagId);

    if (!tag) {
      return reply.code(404).send({
        error: "Tag not found",
      });
    }

    return reply.code(200).send(tag);
  });

  // Update tag
  app.patch("/tags/:id", async (request, reply) => {
    const { id } = request.params as { id: string };

    const tagId = Number(id);

    if (!Number.isInteger(tagId)) {
      return reply.code(400).send({
        error: "Invalid tag ID",
      });
    }

    const { name } = request.body as {
      name: string;
    };

    const updated = await updateTag(tagId, name);

    if (!updated) {
      return reply.code(404).send({
        error: "Tag not found",
      });
    }

    return reply.code(200).send(updated);
  });

  // Delete tag
  app.delete("/tags/:id", async (request, reply) => {
    const { id } = request.params as { id: string };

    const tagId = Number(id);

    if (!Number.isInteger(tagId)) {
      return reply.code(400).send({
        error: "Invalid tag ID",
      });
    }

    const existing = await getTagById(tagId);

    if (!existing) {
      return reply.code(404).send({
        error: "Tag not found",
      });
    }

    await deleteTag(tagId);

    return reply.code(204).send();
  });
}