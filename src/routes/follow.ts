import type { FastifyInstance } from "fastify";
import {
    createFollow,
    getFollowById,
    deleteFollow
} from "../data/follow.js";

export async function followRoutes(app: FastifyInstance) {

    // CREATE
    app.post<{
        Body: {
            followerId: number;
            followingId: number;
        };
    }>("/follows", async (request, reply) => {

        const {
            followerId,
            followingId
        } = request.body;

        const follow = await createFollow(
            followerId,
            followingId
        );

        return reply.code(201).send(follow);
    });


    // READ
    app.get<{
        Params: {
            id: string;
        };
    }>("/follows/:id", async (request, reply) => {

        const id = Number(request.params.id);

        if (Number.isNaN(id)) {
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

        return reply.code(200).send(follow);
    });


    // DELETE / UNFOLLOW
    app.delete<{
        Params: {
            id: string;
        };
    }>("/follows/:id", async (request, reply) => {

        const id = Number(request.params.id);

        if (Number.isNaN(id)) {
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

        await deleteFollow(id);

        return reply.code(204).send();
    });
}