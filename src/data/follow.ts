import { db } from "../prisma/db.js";
import { pgPool } from "../config/postgres.js";

type PublicUser = {
    id: number;
    username: string;
};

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

export async function getFollowers(
    userId: number,
    limit = 50
): Promise<PublicUser[]> {
    const result = await pgPool.query<PublicUser>(
        `SELECT u.id, u.username
         FROM public."follow" AS f
         INNER JOIN public."user" AS u
             ON u.id = f."followerId"
         WHERE f."followingId" = $1
         ORDER BY f.id ASC
         LIMIT $2`,
        [userId, limit]
    );

    return result.rows;
}

export async function getFollowing(
    userId: number,
    limit = 50
): Promise<PublicUser[]> {
    const result = await pgPool.query<PublicUser>(
        `SELECT u.id, u.username
         FROM public."follow" AS f
         INNER JOIN public."user" AS u
             ON u.id = f."followingId"
         WHERE f."followerId" = $1
         ORDER BY f.id ASC
         LIMIT $2`,
        [userId, limit]
    );

    return result.rows;
}
