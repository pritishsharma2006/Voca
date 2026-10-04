import { db } from "../prisma/db.js";

export async function createComment(
    content: string,
    userId: number,
    postId: number
) {
    return await db.orm.public.Comment.create({
        content,
        userId,
        postId
    });
}

export async function getCommentById(id: number) {
    return await db.orm.public.Comment
        .select(
            "id",
            "content",
            "userId",
            "postId"
        )
        .where({ id })
        .first();
}

export async function updateComment(
    id: number,
    content: string
) {
    return await db.orm.public.Comment
        .where({ id })
        .update({
            content
        });
}

export async function deleteComment(id: number) {
    return await db.orm.public.Comment
        .where({ id })
        .delete();
}