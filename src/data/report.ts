
import { db } from "../prisma/db.js";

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

export async function updateReport(
    id: number,
    status: string
) {
    return await db.orm.public.Report
        .where({ id })
        .update({ status });
}

export async function deleteReport(
    id: number,
    userId: number
) {
    return await db.orm.public.Report
        .where({ id, userId })
        .delete();
}
