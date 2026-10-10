import type { FastifyInstance } from "fastify";
import {
    createReport,
    getReportById,
    updateReport,
    deleteReport,
} from "../data/report.js";
import { authenticate } from "../plugins/authenticate.js";

export async function reportRoutes(app: FastifyInstance) {

    // CREATE REPORT
    app.post<{
        Body: {
            postId: number;
            reason: string;
        };
    }>("/reports", {
        preHandler: authenticate
    }, async (request, reply) => {

        const { postId, reason } = request.body;
        const { userId } = request.user as {
            userId: number;
            username: string;
        };

        const report = await createReport(
            postId,
            userId,
            reason,
            "pending"
        );

        return reply.code(201).send(report);
    });


    // READ OWN REPORT
    app.get<{
        Params: { id: string };
    }>("/reports/:id", {
        preHandler: authenticate
    }, async (request, reply) => {

        const id = Number(request.params.id);
        const { userId } = request.user as {
            userId: number;
            username: string;
        };

        if (!Number.isSafeInteger(id) || id <= 0) {
            return reply.code(400).send({
                error: "Invalid report ID"
            });
        }

        const report = await getReportById(id);

        if (!report) {
            return reply.code(404).send({
                error: "Report not found"
            });
        }

        if (report.userId !== userId) {
            return reply.code(403).send({
                error: "Forbidden"
            });
        }

        return reply.code(200).send(report);
    });


    // UPDATE REPORT STATUS — temporarily unavailable
    app.patch<{
        Params: { id: string };
        Body: { status: string };
    }>("/reports/:id", async (_request, reply) => {
        return reply.code(403).send({
            error: "Forbidden",
            message: "Report status updates require moderator permissions"
        });
    });


    // DELETE OWN REPORT
    app.delete<{
        Params: { id: string };
    }>("/reports/:id", {
        preHandler: authenticate
    }, async (request, reply) => {

        const id = Number(request.params.id);
        const { userId } = request.user as {
            userId: number;
            username: string;
        };

        if (!Number.isSafeInteger(id) || id <= 0) {
            return reply.code(400).send({
                error: "Invalid report ID"
            });
        }

        const existing = await getReportById(id);

        if (!existing) {
            return reply.code(404).send({
                error: "Report not found"
            });
        }

        if (existing.userId !== userId) {
            return reply.code(403).send({
                error: "Forbidden"
            });
        }

        await deleteReport(id, userId);

        return reply.code(204).send();
    });
}