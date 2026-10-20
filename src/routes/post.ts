
import type { FastifyInstance } from "fastify";
import {
  createPost,
  getPostById,
  getPostByIdForOwnershipCheck,
  getPosts,
  updatePost,
  deletePost,
} from "../data/post.js";
import { authenticate } from "../plugins/authenticate.js";

export async function postRoutes(app: FastifyInstance) {
  // CREATE — authenticated user creates their own post
  app.post<{
    Body: {
      audioId: number;
      status: string;
      visibility: string;
    };
  }>(
    "/posts",
    { preHandler: authenticate },
    async (request, reply) => {
      const { audioId, status, visibility } = request.body;
      const { userId } = request.user as {
        userId: number;
        username: string;
      };
      if (!Number.isSafeInteger(audioId) || audioId <= 0) {
            return reply.code(400).send({
                error: "Invalid audioId",
                message: "audioId must be a positive integer",
            });
        }

      if (!["published", "unpublished"].includes(status)) {
        return reply.code(400).send({
          error: "Invalid status",
          message: "Status must be 'published' or 'unpublished'",
        });
      }

      if (!["public", "private"].includes(visibility)) {
        return reply.code(400).send({
          error: "Invalid visibility",
          message: "Visibility must be 'public' or 'private'",
        });
      }

      try {
        const post = await createPost(
          userId,
          audioId,
          status,
          visibility
        );

        return reply.code(201).send(post);
      } catch (error) {
        if (error instanceof Error) {
          if (error.message === "AUDIO_NOT_FOUND") {
            return reply.code(404).send({
              error: "Audio Not Found",
            });
          }

          if (error.message === "AUDIO_FORBIDDEN") {
            return reply.code(403).send({
              error: "Forbidden",
              message:
                "You cannot create a post using another user's audio",
            });
          }
        }

        throw error;
      }
    }
  );

  // READ ONE — public
  app.get<{
    Params: {
      id: string;
    };
  }>("/posts/:id", async (request, reply) => {
    const id = Number(request.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
      return reply.code(400).send({
        error: "Bad Request",
      });
    }

    const post = await getPostById(id);

    if (!post) {
      return reply.code(404).send({
        error: "Post Not Found",
      });
    }

    return reply.code(200).send(post);
  });

  // READ MANY + PAGINATION — public
  app.get<{
    Querystring: {
      limit?: string;
      offset?: string;
    };
  }>("/posts", async (request, reply) => {
    const { limit = "10", offset = "0" } = request.query;

    const limitNumber = Number(limit);
    const offsetNumber = Number(offset);

    if (
      !Number.isSafeInteger(limitNumber) ||
      !Number.isSafeInteger(offsetNumber) ||
      limitNumber <= 0 ||
      offsetNumber < 0
    ) {
      return reply.code(400).send({
        error: "Bad Request",
      });
    }

    const finalLimit = Math.min(limitNumber, 10);
    const posts = await getPosts(finalLimit, offsetNumber);

    return reply.code(200).send(posts);
  });

  // UPDATE — only the owner can update
  app.patch<{
    Params: {
      id: string;
    };
    Body: {
      status: string;
    };
  }>(
    "/posts/:id",
    { preHandler: authenticate },
    async (request, reply) => {
      const id = Number(request.params.id);
      const { status } = request.body;
      const { userId } = request.user as {
        userId: number;
        username: string;
      };

      if (!["published", "unpublished"].includes(status)) {
        return reply.code(400).send({
            error: "Invalid status",
            message: "Status must be 'published' or 'unpublished'",
        });
      }

      if (!Number.isSafeInteger(id) || id <= 0) {
        return reply.code(400).send({
          error: "Bad Request",
        });
      }

      const existingPost = await getPostByIdForOwnershipCheck(id);

      if (!existingPost) {
        return reply.code(404).send({
          error: "Post Not Found",
        });
      }

      if (existingPost.userId !== userId) {
        return reply.code(403).send({
          error: "Forbidden",
          message: "You cannot modify another user's post",
        });
      }

      const post = await updatePost(id, userId, status);

      if (!post) {
        return reply.code(404).send({
          error: "Post Not Found",
        });
      }

      return reply.code(200).send(post);
    }
  );

  // DELETE — only the owner can delete
  app.delete<{
    Params: {
      id: string;
    };
  }>(
    "/posts/:id",
    { preHandler: authenticate },
    async (request, reply) => {
      const id = Number(request.params.id);
      const { userId } = request.user as {
        userId: number;
        username: string;
      };

      if (!Number.isSafeInteger(id) || id <= 0) {
        return reply.code(400).send({
          error: "Bad Request",
        });
      }

      const existingPost = await getPostByIdForOwnershipCheck(id);

      if (!existingPost) {
        return reply.code(404).send({
          error: "Post Not Found",
        });
      }

      if (existingPost.userId !== userId) {
        return reply.code(403).send({
          error: "Forbidden",
          message: "You cannot delete another user's post",
        });
      }

      const deleted = await deletePost(id, userId);

      if (!deleted) {
        return reply.code(404).send({
          error: "Post Not Found",
        });
      }

      return reply.code(204).send();
    }
  );
}
