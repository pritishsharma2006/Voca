import type { FastifyInstance } from "fastify";
import {
  createPostTag,
  getPostTag,
  deletePostTag,
} from "../data/postTag.js";

export async function postTagRoutes(app: FastifyInstance) {
  // Add tag to post
  app.post("/post-tags", async (request, reply) => {
    const { postId, tagId } = request.body as {
      postId: number;
      tagId: number;
    };

    const relation = await createPostTag(postId, tagId);

    return reply.code(201).send(relation);
  });

  // Get post-tag relationship
  app.get("/post-tags/:postId/:tagId", async (request, reply) => {
    const { postId, tagId } = request.params as {
      postId: string;
      tagId: string;
    };

    const parsedPostId = Number(postId);
    const parsedTagId = Number(tagId);

    if (
      !Number.isInteger(parsedPostId) ||
      !Number.isInteger(parsedTagId)
    ) {
      return reply.code(400).send({
        error: "Invalid post ID or tag ID",
      });
    }

    const relation = await getPostTag(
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

  // Remove tag from post
  app.delete(
    "/post-tags/:postId/:tagId",
    async (request, reply) => {
      const { postId, tagId } = request.params as {
        postId: string;
        tagId: string;
      };

      const parsedPostId = Number(postId);
      const parsedTagId = Number(tagId);

      if (
        !Number.isInteger(parsedPostId) ||
        !Number.isInteger(parsedTagId)
      ) {
        return reply.code(400).send({
          error: "Invalid post ID or tag ID",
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

      await deletePostTag(parsedPostId, parsedTagId);

      return reply.code(204).send();
    }
  );
}