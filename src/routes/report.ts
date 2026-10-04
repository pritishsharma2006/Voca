import type { FastifyInstance } from "fastify";
import {
  createReport,
  getReportById,
  updateReport,
  deleteReport,
} from "../data/report.js";

export async function reportRoutes(app: FastifyInstance) {
  // Create report
  app.post("/reports", async (request, reply) => {
    const { postId, userId, reason, status } = request.body as {
      postId: number;
      userId: number;
      reason: string;
      status: string;
    };

    const report = await createReport(
      postId,
      userId,
      reason,
      status
    );

    return reply.code(201).send(report);
  });

  // Get report
  app.get("/reports/:id", async (request, reply) => {
    const { id } = request.params as { id: string };

    const reportId = Number(id);

    if (!Number.isInteger(reportId)) {
      return reply.code(400).send({
        error: "Invalid report ID",
      });
    }

    const report = await getReportById(reportId);

    if (!report) {
      return reply.code(404).send({
        error: "Report not found",
      });
    }

    return reply.code(200).send(report);
  });

  // Update report status
  app.patch("/reports/:id", async (request, reply) => {
    const { id } = request.params as { id: string };

    const reportId = Number(id);

    if (!Number.isInteger(reportId)) {
      return reply.code(400).send({
        error: "Invalid report ID",
      });
    }

    const { status } = request.body as {
      status: string;
    };

    const updated = await updateReport(reportId, status);

    if (!updated) {
      return reply.code(404).send({
        error: "Report not found",
      });
    }

    return reply.code(200).send(updated);
  });

  // Delete report
  app.delete("/reports/:id", async (request, reply) => {
    const { id } = request.params as { id: string };

    const reportId = Number(id);

    if (!Number.isInteger(reportId)) {
      return reply.code(400).send({
        error: "Invalid report ID",
      });
    }

    const existing = await getReportById(reportId);

    if (!existing) {
      return reply.code(404).send({
        error: "Report not found",
      });
    }

    await deleteReport(reportId);

    return reply.code(204).send();
  });
}