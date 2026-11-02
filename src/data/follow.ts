import { db } from "../prisma/db.js";
import { getUserById } from "./user.js";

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

export async function getFollowers(userId: number, limit = 50) {
    const follows = await db.orm.public.Follow
        .select("followerId")
        .where({ followingId: userId })
        .limit(limit)
        .all();

    return await Promise.all(
        follows.map((follow) => getUserById(follow.followerId))
    );
}

export async function getFollowing(userId: number, limit = 50) {
    const follows = await db.orm.public.Follow
        .select("followingId")
        .where({ followerId: userId })
        .limit(limit)
        .all();

    return await Promise.all(
        follows.map((follow) => getUserById(follow.followingId))
    );
}