import type { FastifyInstance } from "fastify";
import {
  createPostCategory,
  getPostCategory,
  deletePostCategory,
} from "../data/postCategory.js";

export async function postCategoryRoutes(app: FastifyInstance) {
  // Add category to post
  app.post("/post-categories", async (request, reply) => {
    const { postId, categoryId } = request.body as {
      postId: number;
      categoryId: number;
    };

    const relation = await createPostCategory(postId, categoryId);

    return reply.code(201).send(relation);
  });

  // Get post-category relationship
  app.get("/post-categories/:postId/:categoryId", async (request, reply) => {
    const { postId, categoryId } = request.params as {
      postId: string;
      categoryId: string;
    };

    const parsedPostId = Number(postId);
    const parsedCategoryId = Number(categoryId);

    if (
      !Number.isInteger(parsedPostId) ||
      !Number.isInteger(parsedCategoryId)
    ) {
      return reply.code(400).send({
        error: "Invalid post ID or category ID",
      });
    }

    const relation = await getPostCategory(
      parsedPostId,
      parsedCategoryId
    );

    if (!relation) {
      return reply.code(404).send({
        error: "Post-category relationship not found",
      });
    }

    return reply.code(200).send(relation);
  });

  // Remove category from post
  app.delete(
    "/post-categories/:postId/:categoryId",
    async (request, reply) => {
      const { postId, categoryId } = request.params as {
        postId: string;
        categoryId: string;
      };

      const parsedPostId = Number(postId);
      const parsedCategoryId = Number(categoryId);

      if (
        !Number.isInteger(parsedPostId) ||
        !Number.isInteger(parsedCategoryId)
      ) {
        return reply.code(400).send({
          error: "Invalid post ID or category ID",
        });
      }

      const existing = await getPostCategory(
        parsedPostId,
        parsedCategoryId
      );

      if (!existing) {
        return reply.code(404).send({
          error: "Post-category relationship not found",
        });
      }

      await deletePostCategory(parsedPostId, parsedCategoryId);

      return reply.code(204).send();
    }
  );
}