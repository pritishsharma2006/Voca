import { db } from "../prisma/db.js";
import { pgPool } from "../config/postgres.js";

export async function createPostCategory(
  postId: number,
  categoryId: number
) {
  return await db.orm.public.PostCategory.create({
    postId,
    categoryId,
  });
}

export async function getPostCategory(
  postId: number,
  categoryId: number
) {
  return await db.orm.public.PostCategory
    .select("postId", "categoryId")
    .where({ postId, categoryId })
    .first();
}

export async function getPublicPostCategory(
  postId: number,
  categoryId: number
) {
  const result = await pgPool.query<{
    postId: number;
    categoryId: number;
  }>(
    `
      SELECT
        pc."postId",
        pc."categoryId"
      FROM public."postCategory" AS pc
      INNER JOIN public.post AS p
        ON p.id = pc."postId"
      WHERE pc."postId" = $1
        AND pc."categoryId" = $2
        AND p.status = 'published'
        AND p.visibility = 'public'
    `,
    [postId, categoryId]
  );

  return result.rows[0] ?? null;
}

export async function deletePostCategory(
  postId: number,
  categoryId: number
) {
  return await db.orm.public.PostCategory
    .where({ postId, categoryId })
    .delete();
}