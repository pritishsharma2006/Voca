import { db } from "../prisma/db.js";

export async function createComment(
    content: string,
    userId: number,
    postId: number
) {
    const post = await db.orm.public.Post
        .select("id", "status", "visibility", "isAnonymous")
        .where({ id: postId })
        .first();

    if (!post) {
        throw new Error("POST_NOT_FOUND");
    }

    if (post.status !== "published" || post.visibility !== "public") {
        throw new Error("POST_NOT_AVAILABLE");
    }

    if (post.isAnonymous) {
        throw new Error("COMMENTS_DISABLED");
    }

    return await db.orm.public.Comment.create({
        content,
        userId,
        postId
    });
}

export async function getCommentById(id: number) {
    return await db.orm.public.Comment
        .select("id", "content", "userId", "postId")
        .where({ id })
        .first();
}

export async function getPublicCommentById(id: number) {
    const comment = await getCommentById(id);

    if (!comment) {
        return null;
    }

    const post = await db.orm.public.Post
        .select("id", "status", "visibility", "isAnonymous")
        .where({ id: comment.postId })
        .first();

    if (
        !post ||
        post.status !== "published" ||
        post.visibility !== "public" ||
        post.isAnonymous
    ) {
        return null;
    }

    return comment;
}

export async function updateComment(
    id: number,
    userId: number,
    content: string
) {
    await db.orm.public.Comment
        .where({ id, userId })
        .update({ content });

    return await db.orm.public.Comment
        .select("id", "content", "userId", "postId")
        .where({ id, userId })
        .first();
}

export async function deleteComment(
    id: number,
    userId: number
) {
    return await db.orm.public.Comment
        .where({ id, userId })
        .delete();
}