import { db } from "../prisma/db.js";

export async function createBookmark(
    userId: number,
    postId: number
) {
    return await db.orm.public.Bookmark.create({
        userId,
        postId
    });
}

export async function getBookmarkById(id: number) {
    return await db.orm.public.Bookmark
        .select(
            "id",
            "userId",
            "postId"
        )
        .where({ id })
        .first();
}

export async function deleteBookmark(
    id: number,
    userId: number
) {
    return await db.orm.public.Bookmark
        .where({ id, userId })
        .delete();
}