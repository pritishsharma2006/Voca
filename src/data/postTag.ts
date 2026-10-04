import { db } from "../prisma/db.js";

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

export async function deletePostTag(
  postId: number,
  tagId: number
) {
  return await db.orm.public.PostTag
    .where({ postId, tagId })
    .delete();
}