import type { FastifyInstance } from "fastify";
import {
  createCategory,
  getCategoryById,
  getAllCategories,
  updateCategory,
  deleteCategory,
} from "../data/category.js";
import { authenticate } from "../plugins/authenticate.js";
import { requireModerator } from "../plugins/requireModerator.js";

export async function categoryRoutes(app: FastifyInstance) {
  // Create category — moderators only
  app.post("/categories", {
    preHandler: [authenticate, requireModerator],
  }, async (request, reply) => {
    const { name } = request.body as { name: string };

    if (typeof name !== "string" || !name.trim()) {
      return reply.code(400).send({
        error: "Invalid category name",
      });
    }

    const category = await createCategory(name.trim());

    return reply.code(201).send(category);
  });

  // Get all categories — public
  app.get("/categories", async (_request, reply) => {
    const categories = await getAllCategories();
    return reply.code(200).send(categories);
  });

  // Get category — public
  app.get("/categories/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const categoryId = Number(id);

    if (!Number.isSafeInteger(categoryId) || categoryId <= 0) {
      return reply.code(400).send({
        error: "Invalid category ID",
      });
    }

    const category = await getCategoryById(categoryId);

    if (!category) {
      return reply.code(404).send({
        error: "Category not found",
      });
    }

    return reply.code(200).send(category);
  });

  // Update category — moderators only
  app.patch("/categories/:id", {
    preHandler: [authenticate, requireModerator],
  }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const categoryId = Number(id);
    const { name } = request.body as { name: string };

    if (!Number.isSafeInteger(categoryId) || categoryId <= 0) {
      return reply.code(400).send({
        error: "Invalid category ID",
      });
    }

    if (typeof name !== "string" || !name.trim()) {
      return reply.code(400).send({
        error: "Invalid category name",
      });
    }

    const updated = await updateCategory(categoryId, name.trim());

    if (!updated) {
      return reply.code(404).send({
        error: "Category not found",
      });
    }

    return reply.code(200).send(updated);
  });

  // Delete category — moderators only
  app.delete("/categories/:id", {
    preHandler: [authenticate, requireModerator],
  }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const categoryId = Number(id);

    if (!Number.isSafeInteger(categoryId) || categoryId <= 0) {
      return reply.code(400).send({
        error: "Invalid category ID",
      });
    }

    const existing = await getCategoryById(categoryId);

    if (!existing) {
      return reply.code(404).send({
        error: "Category not found",
      });
    }

    await deleteCategory(categoryId);

    return reply.code(204).send();
  });
}