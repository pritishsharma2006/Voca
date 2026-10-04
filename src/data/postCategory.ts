import { db } from "../prisma/db.js";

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

export async function deletePostCategory(
  postId: number,
  categoryId: number
) {
  return await db.orm.public.PostCategory
    .where({ postId, categoryId })
    .delete();
}