import type { FastifyInstance } from "fastify";
import {
    createAudio,
    getAudioById,
    updateAudio,
    deleteAudio
} from "../data/audio.js";

export async function audioRoutes(app: FastifyInstance) {

    // CREATE
    app.post<{
        Body: {
            audioRef: string;
            length: number;
        };
    }>("/audio", async (request, reply) => {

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

        if (Number.isNaN(id)) {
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


    // UPDATE
    app.patch<{
        Params: {
            id: string;
        };
        Body: {
            audioRef: string;
            length: number;
        };
    }>("/audio/:id", async (request, reply) => {

        const id = Number(request.params.id);
        const { audioRef, length } = request.body;

        if (Number.isNaN(id)) {
            return reply.code(400).send({
                error: "Bad Request"
            });
        }

        const audio = await updateAudio(
            id,
            audioRef,
            length
        );

        if (!audio) {
            return reply.code(404).send({
                error: "Audio Not Found"
            });
        }

        return reply.code(200).send(audio);
    });


    // DELETE
    app.delete<{
        Params: {
            id: string;
        };
    }>("/audio/:id", async (request, reply) => {

        const id = Number(request.params.id);

        if (Number.isNaN(id)) {
            return reply.code(400).send({
                error: "Bad Request"
            });
        }

        const existingAudio = await getAudioById(id);

        if (!existingAudio) {
            return reply.code(404).send({
                error: "Audio Not Found"
            });
        }

        await deleteAudio(id);

        return reply.code(204).send();
    });
}