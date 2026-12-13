
import type { FastifyInstance } from "fastify";
import {
    createBookmark,
    getBookmarkById,
    deleteBookmark
} from "../data/bookmark.js";
import { authenticate } from "../plugins/authenticate.js";
import { isUniqueConstraintViolation } from "../utils/database-errors.js";

export async function bookmarkRoutes(app: FastifyInstance) {

    // CREATE
    app.post<{
        Body: {
            postId: number;
        };
    }>("/bookmarks", {
        preHandler: authenticate
    }, async (request, reply) => {

        const { postId } = request.body;
        const { userId } = request.user as {
            userId: number;
            username: string;
        };

        if (!Number.isSafeInteger(postId) || postId <= 0) {
            return reply.code(400).send({
                error: "Bad Request",
                message: "Invalid postId"
            });
        }

        try {
            const bookmark = await createBookmark(
                userId,
                postId
            );

            return reply.code(201).send(bookmark);
        } catch (error) {
            if (
               isUniqueConstraintViolation(error, "bookmark_userId_postId_key")
            ) {
               return reply.code(409).send({
                   error: "Bookmark already exists",
                });
            }
            if (error instanceof Error) {
                if (error.message === "POST_NOT_FOUND") {
                    return reply.code(404).send({
                        error: "Post Not Found"
                    });
                }

                if (error.message === "POST_NOT_AVAILABLE") {
                    return reply.code(404).send({
                        error: "Post Not Available"
                    });
                }
            }

            throw error;
        }
    });


    // READ
    app.get<{
        Params: {
            id: string;
        };
    }>("/bookmarks/:id", {
        preHandler: authenticate
    }, async (request, reply) => {

        const id = Number(request.params.id);
        const { userId } = request.user as {
            userId: number;
            username: string;
        };

        if (!Number.isSafeInteger(id) || id <= 0) {
            return reply.code(400).send({
                error: "Bad Request"
            });
        }

        const bookmark = await getBookmarkById(id);

        if (!bookmark) {
            return reply.code(404).send({
                error: "Bookmark Not Found"
            });
        }

        if (bookmark.userId !== userId) {
            return reply.code(403).send({
                error: "Forbidden",
                message: "You cannot access another user's bookmark"
            });
        }

        return reply.code(200).send(bookmark);
    });


    // DELETE
    app.delete<{
        Params: {
            id: string;
        };
    }>("/bookmarks/:id", {
        preHandler: authenticate
    }, async (request, reply) => {

        const id = Number(request.params.id);
        const { userId } = request.user as {
            userId: number;
            username: string;
        };

        if (!Number.isSafeInteger(id) || id <= 0) {
            return reply.code(400).send({
                error: "Bad Request"
            });
        }

        const existingBookmark = await getBookmarkById(id);

        if (!existingBookmark) {
            return reply.code(404).send({
                error: "Bookmark Not Found"
            });
        }

        if (existingBookmark.userId !== userId) {
            return reply.code(403).send({
                error: "Forbidden",
                message: "You cannot delete another user's bookmark"
            });
        }

        await deleteBookmark(id, userId);

        return reply.code(204).send();
    });
}
