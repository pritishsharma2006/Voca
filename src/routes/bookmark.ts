import type { FastifyInstance } from "fastify";
import {
    createBookmark,
    getBookmarkById,
    deleteBookmark
} from "../data/bookmark.js";

export async function bookmarkRoutes(app: FastifyInstance) {

    // CREATE
    app.post<{
        Body: {
            userId: number;
            postId: number;
        };
    }>("/bookmarks", async (request, reply) => {

        const {
            userId,
            postId
        } = request.body;

        const bookmark = await createBookmark(
            userId,
            postId
        );

        return reply.code(201).send(bookmark);
    });


    // READ
    app.get<{
        Params: {
            id: string;
        };
    }>("/bookmarks/:id", async (request, reply) => {

        const id = Number(request.params.id);

        if (Number.isNaN(id)) {
            return reply.code(400).send({
                error: "Bad Request"
            });
        }

        const bookmark = await getBookmarkById(id);

        if (!bookmark) {
            return reply.code(404).send({
                error: "Bookmark Not Found"
            });
        }

        return reply.code(200).send(bookmark);
    });


    // DELETE
    app.delete<{
        Params: {
            id: string;
        };
    }>("/bookmarks/:id", async (request, reply) => {

        const id = Number(request.params.id);

        if (Number.isNaN(id)) {
            return reply.code(400).send({
                error: "Bad Request"
            });
        }

        const existingBookmark = await getBookmarkById(id);

        if (!existingBookmark) {
            return reply.code(404).send({
                error: "Bookmark Not Found"
            });
        }

        await deleteBookmark(id);

        return reply.code(204).send();
    });
}