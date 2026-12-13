import type { FastifyInstance } from "fastify";
import {
  createPost,
  getPostById,
  getPostByIdForOwnershipCheck,
  getPostIdentity,
  getPosts,
  getPostsByCategory,
  getPostsByTag,
  getPublicPostAuthor,
  getPublicPostAuthors,
  updatePost,
  deletePost,
} from "../data/post.js";
import { getTagById } from "../data/tag.js";
import { optionalAuthenticate } from "../plugins/optionalAuthenticate.js";
import { getCategoryById } from "../data/category.js";
import { authenticate } from "../plugins/authenticate.js";
import { requireModerator } from "../plugins/requireModerator.js";
import { isUniqueConstraintViolation } from "../utils/database-errors.js";

export async function postRoutes(app: FastifyInstance) {
  async function toPublicPost(post: any) {
    const { userId, ...publicPost } = post;

    if (post.isAnonymous) {
      return publicPost;
    }

    const author = await getPublicPostAuthor(userId);

    return {
      ...publicPost,
      author: author
        ? { id: author.id, username: author.username }
        : null,
    };
  }

  async function toPublicPosts<
      T extends { userId: number; isAnonymous: boolean }
  >(posts: T[]) {
      const authorIds = [
          ...new Set(
              posts
                  .filter((post) => !post.isAnonymous)
                  .map((post) => post.userId)
          ),
      ];

      const authors = await getPublicPostAuthors(authorIds);

      const authorMap = new Map(
          authors.map((author) => [
              author.id,
              {
                  id: author.id,
                  username: author.username,
              },
          ])
      );

      return posts.map((post) => {
          const { userId, ...publicPost } = post;

          if (post.isAnonymous) {
              return publicPost;
          }

          return {
              ...publicPost,
              author: authorMap.get(userId) ?? null,
          };
      });
  }

  // CREATE
  app.post<{
    Body: {
      audioId: number;
      status: string;
      visibility: string;
      isAnonymous?: boolean;
    };
  }>("/posts", { preHandler: authenticate }, async (request, reply) => {
    const { audioId, status, visibility } = request.body;
    const isAnonymous = request.body.isAnonymous ?? false;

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

    if (typeof isAnonymous !== "boolean") {
      return reply.code(400).send({
        error: "Invalid isAnonymous",
        message: "isAnonymous must be a boolean",
      });
    }

    try {
      const post = await createPost(
        userId,
        audioId,
        status,
        visibility,
        isAnonymous
      );

      if (!post) {
        return reply.code(500).send({ error: "Failed to create post" });
      }

      return reply.code(201).send(await toPublicPost(post));
    } catch (error) {
      if (isUniqueConstraintViolation(error, "post_audioId_key")) {
        return reply.code(409).send({
          error: "Audio Already Used",
          message: "This audio is already attached to a post",
        });
      }
      if (error instanceof Error) {
        if (error.message === "AUDIO_NOT_FOUND") {
          return reply.code(404).send({ error: "Audio Not Found" });
        }

        if (error.message === "AUDIO_FORBIDDEN") {
          return reply.code(403).send({
            error: "Forbidden",
            message: "You cannot create a post using another user's audio",
          });
        }

        if (error.message === "AUDIO_ALREADY_USED") {
          return reply.code(409).send({
            error: "Audio Already Used",
            message: "This audio is already attached to a post",
          });
        }
      }

      throw error;
    }
  });

  // READ ONE
  app.get<{ Params: { id: string } }>(
    "/posts/:id",
    async (request, reply) => {
      const id = Number(request.params.id);

      if (!Number.isSafeInteger(id) || id <= 0) {
        return reply.code(400).send({ error: "Bad Request" });
      }

      const post = await getPostById(id);

      if (!post) {
        return reply.code(404).send({ error: "Post Not Found" });
      }

      return reply.code(200).send(await toPublicPost(post));
    }
  );

  // READ MANY
  app.get<{
    Querystring: { limit?: string; offset?: string };
  }>("/posts", { preHandler: optionalAuthenticate }, async (request, reply) => {
    const { limit = "10", offset = "0" } = request.query;
    const limitNumber = Number(limit);
    const offsetNumber = Number(offset);

    if (
      !Number.isSafeInteger(limitNumber) ||
      !Number.isSafeInteger(offsetNumber) ||
      limitNumber <= 0 ||
      offsetNumber < 0
    ) {
      return reply.code(400).send({ error: "Bad Request" });
    }

    const finalLimit = Math.min(limitNumber, 10);
    const guestOnly = !request.user;
    const result = await getPosts(finalLimit, offsetNumber, guestOnly);
    const publicPosts = await toPublicPosts(result.posts);

    return reply.code(200).send({
      ...result,
      posts: publicPosts,
    });
  });

    // READ POSTS BY CATEGORY
  app.get<{
    Params: { categoryId: string };
    Querystring: { limit?: string; offset?: string };
  }>(
    "/categories/:categoryId/posts",
    { preHandler: optionalAuthenticate },
    async (request, reply) => {
      const categoryId = Number(request.params.categoryId);
      const { limit = "10", offset = "0" } = request.query;

      const limitNumber = Number(limit);
      const offsetNumber = Number(offset);

      if (
        !Number.isSafeInteger(categoryId) ||
        categoryId <= 0 ||
        !Number.isSafeInteger(limitNumber) ||
        !Number.isSafeInteger(offsetNumber) ||
        limitNumber <= 0 ||
        offsetNumber < 0
      ) {
        return reply.code(400).send({ error: "Bad Request" });
      }

      const category = await getCategoryById(categoryId);

      if (!category) {
        return reply.code(404).send({ error: "Category Not Found" });
      }

      const result = await getPostsByCategory(
        categoryId,
        Math.min(limitNumber, 10),
        offsetNumber,
        !request.user
      );

      const publicPosts = await toPublicPosts(result.posts);

      return reply.code(200).send({
        ...result,
        posts: publicPosts,
      });
    }
  );

    // READ POSTS BY TAG
  app.get<{
    Params: { tagId: string };
    Querystring: { limit?: string; offset?: string };
  }>(
    "/tags/:tagId/posts",
    { preHandler: optionalAuthenticate },
    async (request, reply) => {
      const tagId = Number(request.params.tagId);
      const { limit = "10", offset = "0" } = request.query;

      const limitNumber = Number(limit);
      const offsetNumber = Number(offset);

      if (
        !Number.isSafeInteger(tagId) ||
        tagId <= 0 ||
        !Number.isSafeInteger(limitNumber) ||
        !Number.isSafeInteger(offsetNumber) ||
        limitNumber <= 0 ||
        offsetNumber < 0
      ) {
        return reply.code(400).send({ error: "Bad Request" });
      }

      const tag = await getTagById(tagId);

      if (!tag) {
        return reply.code(404).send({ error: "Tag Not Found" });
      }

      const result = await getPostsByTag(
        tagId,
        Math.min(limitNumber, 10),
        offsetNumber,
        !request.user
      );

      const publicPosts = await toPublicPosts(result.posts);

      return reply.code(200).send({
        ...result,
        posts: publicPosts,
      });
    }
  );

  // CREATOR IDENTITY — moderators only
  app.get<{ Params: { id: string } }>(
    "/posts/:id/identity",
    { preHandler: [authenticate, requireModerator] },
    async (request, reply) => {
      const id = Number(request.params.id);

      if (!Number.isSafeInteger(id) || id <= 0) {
        return reply.code(400).send({ error: "Bad Request" });
      }

      const post = await getPostIdentity(id);

      if (!post) {
        return reply.code(404).send({ error: "Post Not Found" });
      }

      return reply.code(200).send({
        postId: post.id,
        userId: post.userId,
      });
    }
  );

  // UPDATE — owner only
  app.patch<{
    Params: { id: string };
    Body: { status: string };
  }>("/posts/:id", { preHandler: authenticate }, async (request, reply) => {
    const id = Number(request.params.id);
    const { status } = request.body;

    const { userId } = request.user as {
      userId: number;
      username: string;
    };

    if (!Number.isSafeInteger(id) || id <= 0) {
      return reply.code(400).send({ error: "Bad Request" });
    }

    if (!["published", "unpublished"].includes(status)) {
      return reply.code(400).send({
        error: "Invalid status",
        message: "Status must be 'published' or 'unpublished'",
      });
    }

    const existingPost = await getPostByIdForOwnershipCheck(id);

    if (!existingPost) {
      return reply.code(404).send({ error: "Post Not Found" });
    }

    if (existingPost.userId !== userId) {
      return reply.code(403).send({
        error: "Forbidden",
        message: "You cannot modify another user's post",
      });
    }

    const post = await updatePost(id, userId, status);

    if (!post) {
      return reply.code(404).send({ error: "Post Not Found" });
    }

    return reply.code(200).send(await toPublicPost(post));
  });

  // DELETE — owner only
  app.delete<{ Params: { id: string } }>(
    "/posts/:id",
    { preHandler: authenticate },
    async (request, reply) => {
      const id = Number(request.params.id);

      const { userId } = request.user as {
        userId: number;
        username: string;
      };

      if (!Number.isSafeInteger(id) || id <= 0) {
        return reply.code(400).send({ error: "Bad Request" });
      }

      const existingPost = await getPostByIdForOwnershipCheck(id);

      if (!existingPost) {
        return reply.code(404).send({ error: "Post Not Found" });
      }

      if (existingPost.userId !== userId) {
        return reply.code(403).send({
          error: "Forbidden",
          message: "You cannot delete another user's post",
        });
      }

      const deleted = await deletePost(id, userId);

      if (!deleted) {
        return reply.code(404).send({ error: "Post Not Found" });
      }

      return reply.code(204).send();
    }
  );
}
