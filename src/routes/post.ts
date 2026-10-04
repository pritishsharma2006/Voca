// src/routes/post.ts

import type { FastifyInstance } from "fastify";
import {
    createPost,
    getPostById,
    getPosts,
    updatePost,
    deletePost
} from "../data/post.js";

export async function postRoutes(app: FastifyInstance) {

    // CREATE
    app.post<{
        Body: {
            userId: number;
            audioId: number;
            status: string;
            visibility: string;
        };
    }>("/posts", async (request, reply) => {

        const {
            userId,
            audioId,
            status,
            visibility
        } = request.body;

        const post = await createPost(
            userId,
            audioId,
            status,
            visibility
        );

        return reply.code(201).send(post);
    });


    // READ ONE
    app.get<{
        Params: {
            id: string;
        };
    }>("/posts/:id", async (request, reply) => {

        const id = Number(request.params.id);

        if (Number.isNaN(id)) {
            return reply.code(400).send({
                error: "Bad Request"
            });
        }

        const post = await getPostById(id);

        if (!post) {
            return reply.code(404).send({
                error: "Post Not Found"
            });
        }

        return reply.code(200).send(post);
    });


    // READ MANY + PAGINATION
    app.get<{
        Querystring: {
            limit?: string;
            offset?: string;
        };
    }>("/posts", async (request, reply) => {

        const {
            limit = "10",
            offset = "0"
        } = request.query;

        const limitNumber = Number(limit);
        const offsetNumber = Number(offset);

        if (
            Number.isNaN(limitNumber) ||
            Number.isNaN(offsetNumber) ||
            limitNumber <= 0 ||
            offsetNumber < 0
        ) {
            return reply.code(400).send({
                error: "Bad Request"
            });
        }

        const finalLimit = Math.min(limitNumber, 10);

        const posts = await getPosts(
            finalLimit,
            offsetNumber
        );

        return reply.code(200).send(posts);
    });


    // UPDATE
    app.patch<{
        Params: {
            id: string;
        };
        Body: {
            status: string;
        };
    }>("/posts/:id", async (request, reply) => {

        const id = Number(request.params.id);
        const { status } = request.body;

        if (Number.isNaN(id)) {
            return reply.code(400).send({
                error: "Bad Request"
            });
        }

        const post = await updatePost(id, status);

        if (!post) {
            return reply.code(404).send({
                error: "Post Not Found"
            });
        }

        return reply.code(200).send(post);
    });


    // DELETE
    app.delete<{
        Params: {
            id: string;
        };
    }>("/posts/:id", async (request, reply) => {

        const id = Number(request.params.id);

        if (Number.isNaN(id)) {
            return reply.code(400).send({
                error: "Bad Request"
            });
        }

        const existingPost = await getPostById(id);

        if (!existingPost) {
            return reply.code(404).send({
                error: "Post Not Found"
            });
        }

        await deletePost(id);

        return reply.code(204).send();
    });
}