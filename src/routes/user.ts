import type { FastifyInstance } from "fastify";
import {
    getUserById,
    updateUser,
    deleteUser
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

        const user = await updateUser(id, username);

        if (!user) {
            return reply.code(404).send({
                error: "User Not Found"
            });
        }

        return reply.code(200).send(user);
    });


    // DELETE ACCOUNT
    app.delete<{
        Params: { id: string };
    }>("/users/:id", {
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

        if (id !== userId) {
            return reply.code(403).send({
                error: "Forbidden",
                message: "You can only delete your own account"
            });
        }

        await deleteUser(id);

        return reply.code(204).send();
    });
}