import type { FastifyInstance } from "fastify";
import {
    createComment,
    getCommentById,
    updateComment,
    deleteComment
} from "../data/comment.js";

export async function commentRoutes(app: FastifyInstance) {

    // CREATE
    app.post<{
        Body: {
            content: string;
            userId: number;
            postId: number;
        };
    }>("/comments", async (request, reply) => {

        const {
            content,
            userId,
            postId
        } = request.body;

        const comment = await createComment(
            content,
            userId,
            postId
        );

        return reply.code(201).send(comment);
    });


    // READ
    app.get<{
        Params: {
            id: string;
        };
    }>("/comments/:id", async (request, reply) => {

        const id = Number(request.params.id);

        if (Number.isNaN(id)) {
            return reply.code(400).send({
                error: "Bad Request"
            });
        }

        const comment = await getCommentById(id);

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
    }>("/comments/:id", async (request, reply) => {

        const id = Number(request.params.id);
        const { content } = request.body;

        if (Number.isNaN(id)) {
            return reply.code(400).send({
                error: "Bad Request"
            });
        }

        const comment = await updateComment(id, content);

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
    }>("/comments/:id", async (request, reply) => {

        const id = Number(request.params.id);

        if (Number.isNaN(id)) {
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

        await deleteComment(id);

        return reply.code(204).send();
    });
}