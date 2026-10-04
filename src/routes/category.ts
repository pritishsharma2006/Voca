import type { FastifyInstance } from "fastify";
import {
  createCategory,
  getCategoryById,
  updateCategory,
  deleteCategory,
} from "../data/category.js";

export async function categoryRoutes(app: FastifyInstance) {
  // Create category
  app.post("/categories", async (request, reply) => {
    const { name } = request.body as {
      name: string;
    };

    const category = await createCategory(name);

    return reply.code(201).send(category);
  });

  // Get category
  app.get("/categories/:id", async (request, reply) => {
    const { id } = request.params as { id: string };

    const categoryId = Number(id);

    if (!Number.isInteger(categoryId)) {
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

  // Update category
  app.patch("/categories/:id", async (request, reply) => {
    const { id } = request.params as { id: string };

    const categoryId = Number(id);

    if (!Number.isInteger(categoryId)) {
      return reply.code(400).send({
        error: "Invalid category ID",
      });
    }

    const { name } = request.body as {
      name: string;
    };

    const updated = await updateCategory(categoryId, name);

    if (!updated) {
      return reply.code(404).send({
        error: "Category not found",
      });
    }

    return reply.code(200).send(updated);
  });

  // Delete category
  app.delete("/categories/:id", async (request, reply) => {
    const { id } = request.params as { id: string };

    const categoryId = Number(id);

    if (!Number.isInteger(categoryId)) {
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