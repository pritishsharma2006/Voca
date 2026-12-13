import type { FastifyInstance } from "fastify";
import {
  createPostCategory,
  getPostCategory,
  getPublicPostCategory,
  deletePostCategory,
} from "../data/postCategory.js";
import { getPostByIdForOwnershipCheck } from "../data/post.js";
import { authenticate } from "../plugins/authenticate.js";

export async function postCategoryRoutes(app: FastifyInstance) {
  // Add category to post - owner only
  app.post("/post-categories", {
    preHandler: authenticate,
  }, async (request, reply) => {
    const { postId, categoryId } = request.body as {
      postId: number;
      categoryId: number;
    };

    const { userId } = request.user as {
      userId: number;
      username: string;
    };

    if (
      !Number.isSafeInteger(postId) || postId <= 0 ||
      !Number.isSafeInteger(categoryId) || categoryId <= 0
    ) {
      return reply.code(400).send({
        error: "Invalid post ID or category ID",
      });
    }

    const post = await getPostByIdForOwnershipCheck(postId);

    if (!post) {
      return reply.code(404).send({
        error: "Post not found",
      });
    }

    if (post.userId !== userId) {
      return reply.code(403).send({
        error: "Forbidden",
      });
    }

    const relation = await createPostCategory(
      postId,
      categoryId
    );

    return reply.code(201).send(relation);
  });

  // Get relationship - published public posts only
  app.get("/post-categories/:postId/:categoryId", async (request, reply) => {
    const { postId, categoryId } = request.params as {
      postId: string;
      categoryId: string;
    };

    const parsedPostId = Number(postId);
    const parsedCategoryId = Number(categoryId);

    if (
      !Number.isSafeInteger(parsedPostId) || parsedPostId <= 0 ||
      !Number.isSafeInteger(parsedCategoryId) || parsedCategoryId <= 0
    ) {
      return reply.code(400).send({
        error: "Invalid post ID or category ID",
      });
    }

    const relation = await getPublicPostCategory(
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

  // Remove category from post - owner only
  app.delete("/post-categories/:postId/:categoryId", {
    preHandler: authenticate,
  }, async (request, reply) => {
    const { postId, categoryId } = request.params as {
      postId: string;
      categoryId: string;
    };

    const parsedPostId = Number(postId);
    const parsedCategoryId = Number(categoryId);

    const { userId } = request.user as {
      userId: number;
      username: string;
    };

    if (
      !Number.isSafeInteger(parsedPostId) || parsedPostId <= 0 ||
      !Number.isSafeInteger(parsedCategoryId) || parsedCategoryId <= 0
    ) {
      return reply.code(400).send({
        error: "Invalid post ID or category ID",
      });
    }

    const post = await getPostByIdForOwnershipCheck(parsedPostId);

    if (!post) {
      return reply.code(404).send({
        error: "Post not found",
      });
    }

    if (post.userId !== userId) {
      return reply.code(403).send({
        error: "Forbidden",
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

    await deletePostCategory(
      parsedPostId,
      parsedCategoryId
    );

    return reply.code(204).send();
  });
}