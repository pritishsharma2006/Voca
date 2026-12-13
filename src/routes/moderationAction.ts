
import type { FastifyInstance } from "fastify";
import {
    createModerationAction,
    getModerationActionById,
    deleteModerationAction,
} from "../data/moderationAction.js";
import { getReportById } from "../data/report.js";
import { authenticate } from "../plugins/authenticate.js";
import { requireModerator } from "../plugins/requireModerator.js";
import {
    isForeignKeyConstraintViolation
} from "../utils/database-errors.js";
import { isRequestObject } from "../utils/auth-validation.js";

export async function moderationActionRoutes(
    app: FastifyInstance
) {

    // Create moderation action — moderators only
    app.post<{
        Body: {
            reportId: number;
            action: string;
        };
    }>(
        "/moderation-actions",
        { preHandler: [authenticate, requireModerator] },
        async (request, reply) => {

            if (!isRequestObject(request.body)) {
                return reply.code(400).send({
                    error: "Invalid request body",
                });
            }

            const { reportId, action } = request.body;

            if (
                !Number.isSafeInteger(reportId) ||
                reportId <= 0 ||
                typeof action !== "string" ||
                !action.trim() ||
                action.trim().length > 500
            ) {
                return reply.code(400).send({
                    error: "Invalid report ID or action",
                });
            }

            const report = await getReportById(reportId);

            if (!report) {
                return reply.code(404).send({
                    error: "Report not found",
                });
            }

            const { userId } = request.user as {
                userId: number;
                username: string;
            };

            try {
                const moderationAction =
                    await createModerationAction(
                        reportId,
                        userId,
                        action.trim()
                    );

                return reply.code(201).send(moderationAction);

            } catch (error) {
                if (
                    isForeignKeyConstraintViolation(
                        error,
                        "moderationAction_reportId_fkey"
                    )
                ) {
                    return reply.code(404).send({
                        error: "Report not found",
                    });
                }

                throw error;
            }
        }
    );


    // Get moderation action — moderators only
    app.get<{
        Params: { id: string };
    }>(
        "/moderation-actions/:id",
        { preHandler: [authenticate, requireModerator] },
        async (request, reply) => {

            const actionId = Number(request.params.id);

            if (!Number.isSafeInteger(actionId) || actionId <= 0) {
                return reply.code(400).send({
                    error: "Invalid moderation action ID",
                });
            }

            const moderationAction =
                await getModerationActionById(actionId);

            if (!moderationAction) {
                return reply.code(404).send({
                    error: "Moderation action not found",
                });
            }

            return reply.code(200).send(moderationAction);
        }
    );


    // Delete moderation action — moderators only
    app.delete<{
        Params: { id: string };
    }>(
        "/moderation-actions/:id",
        { preHandler: [authenticate, requireModerator] },
        async (request, reply) => {

            const actionId = Number(request.params.id);

            if (!Number.isSafeInteger(actionId) || actionId <= 0) {
                return reply.code(400).send({
                    error: "Invalid moderation action ID",
                });
            }

            const existing =
                await getModerationActionById(actionId);

            if (!existing) {
                return reply.code(404).send({
                    error: "Moderation action not found",
                });
            }

            await deleteModerationAction(actionId);

            return reply.code(204).send();
        }
    );
}
