
import type { FastifyInstance } from "fastify";
import {
    createComment,
    getCommentById,
    getPublicCommentById,
    updateComment,
    deleteComment
} from "../data/comment.js";
import { authenticate } from "../plugins/authenticate.js";
import { isRequestObject } from "../utils/auth-validation.js";

export async function commentRoutes(app: FastifyInstance) {

    // CREATE
    app.post<{
        Body: {
            content: string;
            postId: number;
        };
    }>("/comments", {
        preHandler: authenticate
    }, async (request, reply) => {

        if (!isRequestObject(request.body)) {
            return reply.code(400).send({
                error: "Invalid request body"
            });
        }

        const { content, postId } = request.body;
        const { userId } = request.user as {
            userId: number;
            username: string;
        };

        if (!Number.isSafeInteger(postId) || postId <= 0) {
            return reply.code(400).send({
                error: "Invalid postId"
            });
        }

        if (
            typeof content !== "string" ||
            !content.trim() ||
            content.trim().length > 2000
        ) {
            return reply.code(400).send({
                error: "Invalid comment content"
            });
        }

        try {
            const comment = await createComment(
                content.trim(),
                userId,
                postId
            );

            return reply.code(201).send(comment);

        } catch (error) {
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

                if (error.message === "COMMENTS_DISABLED") {
                    return reply.code(403).send({
                        error: "Comments are disabled for anonymous posts"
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
    }>("/comments/:id", async (request, reply) => {

        const id = Number(request.params.id);

        if (!Number.isSafeInteger(id) || id <= 0) {
            return reply.code(400).send({
                error: "Bad Request"
            });
        }

        const comment = await getPublicCommentById(id);

        if (!comment) {
            return reply.code(404).send({
                error: "Comment Not Found"
            });
        }

        return reply.code(200).send(comment);
    });


    // UPDATE
    app.patch<{
        Params: {
            id: string;
        };
        Body: {
            content: string;
        };
    }>("/comments/:id", {
        preHandler: authenticate
    }, async (request, reply) => {

        if (!isRequestObject(request.body)) {
            return reply.code(400).send({
                error: "Invalid request body"
            });
        }

        const id = Number(request.params.id);
        const { content } = request.body;
        const { userId } = request.user as {
            userId: number;
            username: string;
        };

        if (!Number.isSafeInteger(id) || id <= 0) {
            return reply.code(400).send({
                error: "Bad Request"
            });
        }

        if (
            typeof content !== "string" ||
            !content.trim() ||
            content.trim().length > 2000
        ) {
            return reply.code(400).send({
                error: "Invalid comment content"
            });
        }

        const existingComment = await getCommentById(id);

        if (!existingComment) {
            return reply.code(404).send({
                error: "Comment Not Found"
            });
        }

        if (existingComment.userId !== userId) {
            return reply.code(403).send({
                error: "Forbidden",
                message: "You cannot modify another user's comment"
            });
        }

        const comment = await updateComment(
            id,
            userId,
            content.trim()
        );

        if (!comment) {
            return reply.code(404).send({
                error: "Comment Not Found"
            });
        }

        return reply.code(200).send(comment);
    });


    // DELETE
    app.delete<{
        Params: {
            id: string;
        };
    }>("/comments/:id", {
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

        const existingComment = await getCommentById(id);

        if (!existingComment) {
            return reply.code(404).send({
                error: "Comment Not Found"
            });
        }

        if (existingComment.userId !== userId) {
            return reply.code(403).send({
                error: "Forbidden",
                message: "You cannot delete another user's comment"
            });
        }

        await deleteComment(id, userId);

        return reply.code(204).send();
    });
}
