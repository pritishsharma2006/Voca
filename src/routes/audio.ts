import type { FastifyInstance } from "fastify";
import {
    createAudio,
    getAudioById,
    getAudioOwnerById,
    updateAudio,
    deleteAudio
} from "../data/audio.js";
import { authenticate } from "../plugins/authenticate.js";

export async function audioRoutes(app: FastifyInstance) {

    // CREATE — authenticated users only
    app.post<{
        Body: {
            audioRef: string;
            length: number;
        };
    }>("/audio", {
        preHandler: authenticate
    }, async (request, reply) => {

        const { audioRef, length } = request.body;

        const audio = await createAudio(
            audioRef,
            length
        );

        return reply.code(201).send(audio);
    });


    // READ
    app.get<{
        Params: {
            id: string;
        };
    }>("/audio/:id", async (request, reply) => {

        const id = Number(request.params.id);

        if (!Number.isSafeInteger(id) || id <= 0) {
            return reply.code(400).send({
                error: "Bad Request"
            });
        }

        const audio = await getAudioById(id);

        if (!audio) {
            return reply.code(404).send({
                error: "Audio Not Found"
            });
        }

        return reply.code(200).send(audio);
    });


    // UPDATE — ownership protection will be added with the post lifecycle
    app.patch<{
    Params: { id: string };
    Body: {
        audioRef: string;
        length: number;
    };
}>("/audio/:id", {
    preHandler: authenticate
}, async (request, reply) => {
    const id = Number(request.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
        return reply.code(400).send({ error: "Bad Request" });
    }

    const audio = await getAudioById(id);

    if (!audio) {
        return reply.code(404).send({ error: "Audio Not Found" });
    }

    const { userId } = request.user as {
        userId: number;
        username: string;
    };

    const owner = await getAudioOwnerById(id);

    if (!owner) {
        return reply.code(409).send({
            error: "Audio is not associated with a post"
        });
    }

    if (owner.userId !== userId) {
        return reply.code(403).send({ error: "Forbidden" });
    }

    const { audioRef, length } = request.body;
    const updatedAudio = await updateAudio(id, audioRef, length);

    return reply.code(200).send(updatedAudio);
});


    // DELETE — ownership protection will be added with the post lifecycle
    app.delete<{
    Params: { id: string };
}>("/audio/:id", {
    preHandler: authenticate
}, async (request, reply) => {
    const id = Number(request.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
        return reply.code(400).send({ error: "Bad Request" });
    }

    const audio = await getAudioById(id);

    if (!audio) {
        return reply.code(404).send({ error: "Audio Not Found" });
    }

    const { userId } = request.user as {
        userId: number;
        username: string;
    };

    const owner = await getAudioOwnerById(id);

    if (!owner) {
        return reply.code(409).send({
            error: "Audio is not associated with a post"
        });
    }

    if (owner.userId !== userId) {
        return reply.code(403).send({ error: "Forbidden" });
    }

    await deleteAudio(id);

    return reply.code(204).send();
});
}