import type { FastifyInstance } from "fastify";
import {
  createPostTag,
  getPostTag,
  getPublicPostTag,
  deletePostTag,
} from "../data/postTag.js";
import { getPostByIdForOwnershipCheck } from "../data/post.js";
import { authenticate } from "../plugins/authenticate.js";

export async function postTagRoutes(app: FastifyInstance) {
  // Add tag to post - owner only
  app.post("/post-tags", {
    preHandler: authenticate,
  }, async (request, reply) => {
    const { postId, tagId } = request.body as {
      postId: number;
      tagId: number;
    };

    const { userId } = request.user as {
      userId: number;
      username: string;
    };

    if (
      !Number.isSafeInteger(postId) || postId <= 0 ||
      !Number.isSafeInteger(tagId) || tagId <= 0
    ) {
      return reply.code(400).send({
        error: "Invalid post ID or tag ID",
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

    const relation = await createPostTag(
      postId,
      tagId
    );

    return reply.code(201).send(relation);
  });

  // Get relationship - published public posts only
  app.get("/post-tags/:postId/:tagId", async (request, reply) => {
    const { postId, tagId } = request.params as {
      postId: string;
      tagId: string;
    };

    const parsedPostId = Number(postId);
    const parsedTagId = Number(tagId);

    if (
      !Number.isSafeInteger(parsedPostId) || parsedPostId <= 0 ||
      !Number.isSafeInteger(parsedTagId) || parsedTagId <= 0
    ) {
      return reply.code(400).send({
        error: "Invalid post ID or tag ID",
      });
    }

    const relation = await getPublicPostTag(
      parsedPostId,
      parsedTagId
    );

    if (!relation) {
      return reply.code(404).send({
        error: "Post-tag relationship not found",
      });
    }

    return reply.code(200).send(relation);
  });

  // Remove tag from post - owner only
  app.delete("/post-tags/:postId/:tagId", {
    preHandler: authenticate,
  }, async (request, reply) => {
    const { postId, tagId } = request.params as {
      postId: string;
      tagId: string;
    };

    const parsedPostId = Number(postId);
    const parsedTagId = Number(tagId);

    const { userId } = request.user as {
      userId: number;
      username: string;
    };

    if (
      !Number.isSafeInteger(parsedPostId) || parsedPostId <= 0 ||
      !Number.isSafeInteger(parsedTagId) || parsedTagId <= 0
    ) {
      return reply.code(400).send({
        error: "Invalid post ID or tag ID",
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

    const existing = await getPostTag(
      parsedPostId,
      parsedTagId
    );

    if (!existing) {
      return reply.code(404).send({
        error: "Post-tag relationship not found",
      });
    }

    await deletePostTag(
      parsedPostId,
      parsedTagId
    );

    return reply.code(204).send();
  });
}