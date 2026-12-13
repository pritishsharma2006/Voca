
import type { FastifyInstance } from "fastify";
import {
    createReport,
    getReportById,
    updateReportStatus,
    deleteReport,
} from "../data/report.js";
import { authenticate } from "../plugins/authenticate.js";
import { requireModerator } from "../plugins/requireModerator.js";
import { isRequestObject } from "../utils/auth-validation.js";

export async function reportRoutes(app: FastifyInstance) {

    // Create report
    app.post<{
        Body: { postId: number; reason: string };
    }>("/reports", {
        preHandler: authenticate,
    }, async (request, reply) => {

        if (!isRequestObject(request.body)) {
            return reply.code(400).send({
                error: "Invalid request body",
            });
        }

        const { postId, reason } = request.body;
        const { userId } = request.user as {
            userId: number;
            username: string;
        };

        if (
            !Number.isSafeInteger(postId) ||
            postId <= 0 ||
            typeof reason !== "string" ||
            !reason.trim() ||
            reason.trim().length > 1000
        ) {
            return reply.code(400).send({
                error: "Invalid post ID or report reason",
            });
        }

        try {
            const report = await createReport(
                postId,
                userId,
                reason.trim(),
                "pending"
            );

            return reply.code(201).send(report);

        } catch (error) {
            if (error instanceof Error) {

                if (error.message === "POST_NOT_FOUND") {
                    return reply.code(404).send({
                        error: "Post Not Found",
                    });
                }

                if (error.message === "POST_NOT_AVAILABLE") {
                    return reply.code(404).send({
                        error: "Post Not Available",
                    });
                }
            }

            throw error;
        }
    });


    // Read own report
    app.get<{
        Params: { id: string };
    }>("/reports/:id", {
        preHandler: authenticate,
    }, async (request, reply) => {

        const id = Number(request.params.id);
        const { userId } = request.user as {
            userId: number;
            username: string;
        };

        if (!Number.isSafeInteger(id) || id <= 0) {
            return reply.code(400).send({
                error: "Invalid report ID",
            });
        }

        const report = await getReportById(id);

        if (!report) {
            return reply.code(404).send({
                error: "Report not found",
            });
        }

        if (report.userId !== userId) {
            return reply.code(403).send({
                error: "Forbidden",
            });
        }

        return reply.code(200).send(report);
    });


    // Update report status — moderators only
    app.patch<{
        Params: { id: string };
        Body: { status: string };
    }>("/reports/:id", {
        preHandler: [authenticate, requireModerator],
    }, async (request, reply) => {

        if (!isRequestObject(request.body)) {
            return reply.code(400).send({
                error: "Invalid request body",
            });
        }

        const reportId = Number(request.params.id);
        const { status } = request.body;

        if (!Number.isSafeInteger(reportId) || reportId <= 0) {
            return reply.code(400).send({
                error: "Invalid report ID",
            });
        }

        const allowedStatuses = [
            "pending",
            "reviewed",
            "resolved"
        ];

        if (!allowedStatuses.includes(status)) {
            return reply.code(400).send({
                error: "Invalid report status",
                allowedStatuses,
            });
        }

        const { userId } = request.user as {
            userId: number;
            username: string;
        };

        const result = await updateReportStatus(
            reportId,
            userId,
            status
        );

        if (result.outcome === "NOT_FOUND") {
            return reply.code(404).send({
                error: "Report not found",
            });
        }

        if (result.outcome === "INVALID_TRANSITION") {
            return reply.code(409).send({
                error: "Invalid report status transition",
                currentStatus: result.currentStatus,
                requestedStatus: status,
            });
        }

        return reply.code(200).send(result.report);
    });


    // Delete own report
    app.delete<{
        Params: { id: string };
    }>("/reports/:id", {
        preHandler: authenticate,
    }, async (request, reply) => {

        const id = Number(request.params.id);
        const { userId } = request.user as {
            userId: number;
            username: string;
        };

        if (!Number.isSafeInteger(id) || id <= 0) {
            return reply.code(400).send({
                error: "Invalid report ID",
            });
        }

        const result = await deleteReport(id, userId);

        if (result === "NOT_FOUND") {
            return reply.code(404).send({
                error: "Report not found",
            });
        }

        if (result === "FORBIDDEN") {
            return reply.code(403).send({
                error: "Forbidden",
            });
        }

        if (result === "ALREADY_MODERATED") {
            return reply.code(409).send({
                error: "Report cannot be deleted",
                message: "Moderated reports cannot be withdrawn",
            });
        }

        return reply.code(204).send();
    });
}
