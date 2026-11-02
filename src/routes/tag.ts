import type { FastifyInstance } from "fastify";
import {
  createTag,
  getTagById,
  getAllTags,
  updateTag,
  deleteTag,
} from "../data/tag.js";
import { authenticate } from "../plugins/authenticate.js";
import { requireModerator } from "../plugins/requireModerator.js";

export async function tagRoutes(app: FastifyInstance) {
  // Create tag — moderators only
  app.post("/tags", {
    preHandler: [authenticate, requireModerator],
  }, async (request, reply) => {
    const { name } = request.body as { name: string };

    if (typeof name !== "string" || !name.trim()) {
      return reply.code(400).send({
        error: "Invalid tag name",
      });
    }

    const tag = await createTag(name.trim());

    return reply.code(201).send(tag);
  });

  // Get all tags — public
  app.get("/tags", async (_request, reply) => {
    const tags = await getAllTags();
    return reply.code(200).send(tags);
  });

  // Get tag — public
  app.get("/tags/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const tagId = Number(id);

    if (!Number.isSafeInteger(tagId) || tagId <= 0) {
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

  // Update tag — moderators only
  app.patch("/tags/:id", {
    preHandler: [authenticate, requireModerator],
  }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const tagId = Number(id);
    const { name } = request.body as { name: string };

    if (!Number.isSafeInteger(tagId) || tagId <= 0) {
      return reply.code(400).send({
        error: "Invalid tag ID",
      });
    }

    if (typeof name !== "string" || !name.trim()) {
      return reply.code(400).send({
        error: "Invalid tag name",
      });
    }

    const updated = await updateTag(tagId, name.trim());

    if (!updated) {
      return reply.code(404).send({
        error: "Tag not found",
      });
    }

    return reply.code(200).send(updated);
  });

  // Delete tag — moderators only
  app.delete("/tags/:id", {
    preHandler: [authenticate, requireModerator],
  }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const tagId = Number(id);

    if (!Number.isSafeInteger(tagId) || tagId <= 0) {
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