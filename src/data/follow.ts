import { db } from "../prisma/db.js";

export async function createFollow(
    followerId: number,
    followingId: number
) {
    return await db.orm.public.Follow.create({
        followerId,
        followingId
    });
}

export async function getFollowById(id: number) {
    return await db.orm.public.Follow
        .select(
            "id",
            "followerId",
            "followingId"
        )
        .where({ id })
        .first();
}

export async function deleteFollow(
    id: number,
    followerId: number
) {
    return await db.orm.public.Follow
        .where({ id, followerId })
        .delete();
}