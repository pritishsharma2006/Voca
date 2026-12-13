
import type { FastifyInstance } from "fastify";
import {
    createReshare,
    getReshareById,
    deleteReshare,
} from "../data/reshare.js";
import { authenticate } from "../plugins/authenticate.js";
import { isUniqueConstraintViolation } from "../utils/database-errors.js";

export async function reshareRoutes(app: FastifyInstance) {

    // CREATE
    app.post<{
        Body: {
            postId: number;
        };
    }>("/reshares", {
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
                message: "Invalid postId",
            });
        }

        try {
            const reshare = await createReshare(userId, postId);

            return reply.code(201).send(reshare);
        } catch (error) {
            if (
                isUniqueConstraintViolation(error, "reshare_userId_postId_key")
            ) {
                return reply.code(409).send({
                    error: "Reshare already exists",
                });
            }
            if (error instanceof Error) {
                if (error.message === "POST_NOT_FOUND") {
                    return reply.code(404).send({
                        error: "Post Not Found",
                    });
                }

                if (error.message === "POST_NOT_AVAILABLE") {
                    return reply.code(404).send({
                        error: "Post Not Available",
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
    }>("/reshares/:id", {
        preHandler: authenticate
    }, async (request, reply) => {

        const id = Number(request.params.id);
        const { userId } = request.user as {
            userId: number;
            username: string;
        };

        if (!Number.isSafeInteger(id) || id <= 0) {
            return reply.code(400).send({
                error: "Invalid reshare ID",
            });
        }

        const reshare = await getReshareById(id);

        if (!reshare) {
            return reply.code(404).send({
                error: "Reshare not found",
            });
        }

        if (reshare.userId !== userId) {
            return reply.code(403).send({
                error: "Forbidden",
                message: "You cannot access another user's reshare",
            });
        }

        return reply.code(200).send(reshare);
    });


    // DELETE
    app.delete<{
        Params: {
            id: string;
        };
    }>("/reshares/:id", {
        preHandler: authenticate
    }, async (request, reply) => {

        const id = Number(request.params.id);
        const { userId } = request.user as {
            userId: number;
            username: string;
        };

        if (!Number.isSafeInteger(id) || id <= 0) {
            return reply.code(400).send({
                error: "Invalid reshare ID",
            });
        }

        const existing = await getReshareById(id);

        if (!existing) {
            return reply.code(404).send({
                error: "Reshare not found",
            });
        }

        if (existing.userId !== userId) {
            return reply.code(403).send({
                error: "Forbidden",
                message: "You cannot delete another user's reshare",
            });
        }

        await deleteReshare(id, userId);

        return reply.code(204).send();
    });
}