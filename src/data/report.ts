
import { db } from "../prisma/db.js";
import { pgPool } from "../config/postgres.js";

export async function createReport(
    postId: number,
    userId: number,
    reason: string,
    status: string
) {
    const post = await db.orm.public.Post
        .select("id", "status", "visibility")
        .where({ id: postId })
        .first();

    if (!post) {
        throw new Error("POST_NOT_FOUND");
    }

    if (post.status !== "published" || post.visibility !== "public") {
        throw new Error("POST_NOT_AVAILABLE");
    }

    return await db.orm.public.Report.create({
        postId,
        userId,
        reason,
        status,
    });
}

export async function getReportById(id: number) {
    return await db.orm.public.Report
        .select("id", "postId", "userId", "reason", "status")
        .where({ id })
        .first();
}

export async function updateReportStatus(
    reportId: number,
    moderatorId: number,
    status: string
) {
    const client = await pgPool.connect();

    try {
        await client.query("BEGIN");

        const result = await client.query(
            `SELECT id, "postId", "userId", reason, status
             FROM public.report
             WHERE id = $1
             FOR UPDATE`,
            [reportId]
        );

        const report = result.rows[0];

        if (!report) {
            await client.query("ROLLBACK");

            return { outcome: "NOT_FOUND" } as const;
        }

        const transitions: Record<string, string[]> = {
            pending: ["reviewed", "resolved"],
            reviewed: ["resolved"],
            resolved: [],
        };

        if (!transitions[report.status]?.includes(status)) {
            await client.query("ROLLBACK");

            return {
                outcome: "INVALID_TRANSITION",
                currentStatus: report.status,
            } as const;
        }

        const updated = await client.query(
            `UPDATE public.report
             SET status = $1, "updatedAt" = NOW()
             WHERE id = $2
             RETURNING id, "postId", "userId", reason, status`,
            [status, reportId]
        );

        await client.query(
            `INSERT INTO public."moderationAction"
                ("reportId", "moderatorId", action)
             VALUES ($1, $2, $3)`,
            [
                reportId,
                moderatorId,
                `Status changed from ${report.status} to ${status}`,
            ]
        );

        await client.query("COMMIT");

        return {
            outcome: "UPDATED",
            report: updated.rows[0],
        } as const;

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function deleteReport(
    id: number,
    userId: number
) {
    const client = await pgPool.connect();

    try {
        await client.query("BEGIN");

        const result = await client.query(
            `SELECT id, "userId", status
             FROM public.report
             WHERE id = $1
             FOR UPDATE`,
            [id]
        );

        const report = result.rows[0];

        if (!report) {
            await client.query("ROLLBACK");
            return "NOT_FOUND" as const;
        }

        if (report.userId !== userId) {
            await client.query("ROLLBACK");
            return "FORBIDDEN" as const;
        }

        const actions = await client.query(
            `SELECT 1
             FROM public."moderationAction"
             WHERE "reportId" = $1
             LIMIT 1`,
            [id]
        );

        if (
            report.status !== "pending" ||
            actions.rows.length > 0
        ) {
            await client.query("ROLLBACK");
            return "ALREADY_MODERATED" as const;
        }

        await client.query(
            `DELETE FROM public.report
             WHERE id = $1 AND "userId" = $2`,
            [id, userId]
        );

        await client.query("COMMIT");

        return "DELETED" as const;

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
