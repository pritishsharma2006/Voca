
import type { FastifyReply, FastifyRequest } from "fastify";
import { db } from "../prisma/db.js";

export async function requireModerator(
    request: FastifyRequest,
    reply: FastifyReply
) {
    const { userId } = request.user as {
        userId: number;
        username: string;
    };

    const user = await db.orm.public.User
        .select("id", "role")
        .where({ id: userId })
        .first();

    if (!user) {
        return reply.code(401).send({
            error: "Unauthorized",
            message: "User account not found"
        });
    }

    if (user.role !== "MODERATOR") {
        return reply.code(403).send({
            error: "Forbidden",
            message: "Moderator permissions required"
        });
    }
}
