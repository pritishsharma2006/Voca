import { db } from "../prisma/db.js";

export async function createReshare(
    userId: number,
    postId: number
) {
    return await db.orm.public.Reshare.create({
        userId,
        postId,
    });
}

export async function getReshareById(id: number) {
    return await db.orm.public.Reshare
        .select("id", "userId", "postId")
        .where({ id })
        .first();
}

export async function deleteReshare(
    id: number,
    userId: number
) {
    return await db.orm.public.Reshare
        .where({ id, userId })
        .delete();
}