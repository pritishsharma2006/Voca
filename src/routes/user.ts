import type { FastifyInstance } from "fastify";
import {
    getUserById,
    updateUser
} from "../data/user.js";
import { authenticate } from "../plugins/authenticate.js";

export async function userRoutes(app: FastifyInstance) {

    // READ PUBLIC PROFILE
    app.get<{
        Params: { id: string };
    }>("/users/:id", async (request, reply) => {

        const id = Number(request.params.id);

        if (!Number.isSafeInteger(id) || id <= 0) {
            return reply.code(400).send({
                error: "Bad Request"
            });
        }

        const user = await getUserById(id);

        if (!user) {
            return reply.code(404).send({
                error: "User Not Found"
            });
        }

        return reply.code(200).send(user);
    });


    // CREATE USER
    // we can create a user using /auth/register route


    // UPDATE PROFILE
    app.patch<{
        Params: { id: string };
        Body: { username: string };
    }>("/users/:id", {
        preHandler: authenticate
    }, async (request, reply) => {

        const id = Number(request.params.id);
        const { username } = request.body;

        if (
            typeof username !== "string" ||
            username.trim().length === 0 ||
            username.trim().length > 30
        ) {
            return reply.code(400).send({
                error: "Invalid username"
            });
        }

        const { userId } = request.user as {
            userId: number;
            username: string;
        };

        if (!Number.isSafeInteger(id) || id <= 0) {
            return reply.code(400).send({
                error: "Bad Request"
            });
        }

        if (id !== userId) {
            return reply.code(403).send({
                error: "Forbidden",
                message: "You can only update your own profile"
            });
        }

        const user = await updateUser(id, username.trim());

        if (!user) {
            return reply.code(404).send({
                error: "User Not Found"
            });
        }

        return reply.code(200).send(user);
    });


    // DELETE ACCOUNT
    // DELETE ACCOUNT - TEMPORARILY DISABLED
    app.delete<{
        Params: { id: string };
    }>("/users/:id", {
        preHandler: authenticate
        }, async (_request, reply) => {
            return reply.code(503).send({
                error: "Account deletion is temporarily unavailable"
            });
    });
}