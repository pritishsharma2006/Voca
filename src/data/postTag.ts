import { db } from "../prisma/db.js";
import { pgPool } from "../config/postgres.js";

export async function createPostTag(
  postId: number,
  tagId: number
) {
  return await db.orm.public.PostTag.create({
    postId,
    tagId,
  });
}

export async function getPostTag(
  postId: number,
  tagId: number
) {
  return await db.orm.public.PostTag
    .select("postId", "tagId")
    .where({ postId, tagId })
    .first();
}

export async function getPublicPostTag(
  postId: number,
  tagId: number
) {
  const result = await pgPool.query<{
    postId: number;
    tagId: number;
  }>(
    `
      SELECT
        pt."postId",
        pt."tagId"
      FROM public."postTag" AS pt
      INNER JOIN public.post AS p
        ON p.id = pt."postId"
      WHERE pt."postId" = $1
        AND pt."tagId" = $2
        AND p.status = 'published'
        AND p.visibility = 'public'
    `,
    [postId, tagId]
  );

  return result.rows[0] ?? null;
}

export async function deletePostTag(
  postId: number,
  tagId: number
) {
  return await db.orm.public.PostTag
    .where({ postId, tagId })
    .delete();
}