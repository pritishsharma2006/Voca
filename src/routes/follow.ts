import type { FastifyInstance } from "fastify";
import {
    createFollow,
    getFollowById,
    deleteFollow
} from "../data/follow.js";
import { authenticate } from "../plugins/authenticate.js";
import { isUniqueConstraintViolation } from "../utils/database-errors.js";

export async function followRoutes(app: FastifyInstance) {

    // CREATE
    app.post<{
        Body: {
            followingId: number;
        };
    }>("/follows", {
        preHandler: authenticate
    }, async (request, reply) => {

        const { followingId } = request.body;
        const { userId } = request.user as {
            userId: number;
            username: string;
        };

        if (!Number.isSafeInteger(followingId) || followingId <= 0) {
            return reply.code(400).send({
                error: "Bad Request"
            });
        }

        if (followingId === userId) {
            return reply.code(400).send({
                error: "You cannot follow yourself"
            });
        }

        try {
            const follow = await createFollow(userId, followingId);

            return reply.code(201).send(follow);
        } catch (error) {
            if (
                isUniqueConstraintViolation(
                    error,
                    "follow_followerId_followingId_key"
                )
            ) {
                return reply.code(409).send({
                    error: "Already following this user"
                });
            }

            throw error;
        }
    });


    // READ
    app.get<{
        Params: {
            id: string;
        };
    }>("/follows/:id", {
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

        const follow = await getFollowById(id);

        if (!follow) {
            return reply.code(404).send({
                error: "Follow Not Found"
            });
        }

        if (follow.followerId !== userId) {
            return reply.code(403).send({
                error: "Forbidden",
                message: "You cannot access another user's follow relationship"
            });
        }

        return reply.code(200).send(follow);
    });


    // DELETE / UNFOLLOW
    app.delete<{
        Params: {
            id: string;
        };
    }>("/follows/:id", {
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

        const existingFollow = await getFollowById(id);

        if (!existingFollow) {
            return reply.code(404).send({
                error: "Follow Not Found"
            });
        }

        if (existingFollow.followerId !== userId) {
            return reply.code(403).send({
                error: "Forbidden",
                message: "You cannot unfollow on behalf of another user"
            });
        }

        await deleteFollow(id, userId);

        return reply.code(204).send();
    });
}