import type { FastifyInstance } from "fastify";
import { getUserById } from "../data/user.js";
import { createUser } from "../data/user.js";

export async function userRoutes(app: FastifyInstance) {
    app.get<{ Params: { id: string } }>("/users/:id", async (request, reply) => {
        const id: number = Number(request.params.id);

        if (Number.isNaN(id)) {
            return reply.code(400).send({
                error: "Bad Request"
            });
        }

        const user = await getUserById(id);

        if (!user) {
            return reply.code(404).send({
                error: "user not found"
            });
        }

        return user;
    });


    app.post<{
        Body: {
        username: string;
        email: string;
        password: string;
        };
    }>("/users",async (request,reply)=>{
        const { username, email, password } = request.body;
        const user  = await createUser(username,email,password);
        return reply.code(201).send({
            id:user.id,
            username : user.username,
            email: user.email,
            verifiedStatus: user.verifiedStatus
        });
    });
}