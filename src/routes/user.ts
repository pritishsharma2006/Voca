import type { FastifyInstance } from "fastify";
import {
    getUserById,
    updateUser,
    searchPublicUsers
} from "../data/user.js";
import {
    getFollowers,
    getFollowing
} from "../data/follow.js";
import { authenticate } from "../plugins/authenticate.js";
import {
    validateUsername,
    isRequestObject
} from "../utils/auth-validation.js";
import {
    isUniqueConstraintViolation
} from "../utils/database-errors.js";

export async function userRoutes(app: FastifyInstance) {

    // SEARCH PUBLIC USERS
    app.get<{
        Querystring: { q?: string };
    }>("/users/search", async (request, reply) => {

    const query = request.query.q?.trim();

        if (
            !query ||
            query.length === 0 ||
            query.length > 30
        ) {
            return reply.code(400).send({
                error: "Invalid search query"
            });
        }

        const users = await searchPublicUsers(query);

        return reply.code(200).send(users);
    });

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

    if (!Number.isSafeInteger(id) || id <= 0) {
        return reply.code(400).send({
            error: "Bad Request"
        });
    }

    const { userId } = request.user as {
        userId: number;
        username: string;
    };

    if (id !== userId) {
        return reply.code(403).send({
            error: "Forbidden",
            message: "You can only update your own profile"
        });
    }

    if (!isRequestObject(request.body)) {
        return reply.code(400).send({
            error: "Invalid request body"
        });
    }

    const username = validateUsername(
        request.body.username
    );

    if (!username) {
        return reply.code(400).send({
            error: "Invalid username",
            message:
                "Username must contain 3-30 letters, numbers or underscores"
        });
    }

    try {
        const user = await updateUser(id, username);

        if (!user) {
            return reply.code(404).send({
                error: "User Not Found"
            });
        }

        return reply.code(200).send(user);

    } catch (error) {

        if (
            isUniqueConstraintViolation(
                error,
                "user_username_key"
            )
        ) {
            return reply.code(409).send({
                error: "Username already exists"
            });
        }

        throw error;
    }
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

    // GET USER'S FOLLOWERS
app.get<{
    Params: { id: string };
}>("/users/:id/followers", async (request, reply) => {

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

    const followers = await getFollowers(id);

    return reply.code(200).send(followers);
});


// GET USER'S FOLLOWING
app.get<{
    Params: { id: string };
}>("/users/:id/following", async (request, reply) => {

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

    const following = await getFollowing(id);

    return reply.code(200).send(following);
});
}