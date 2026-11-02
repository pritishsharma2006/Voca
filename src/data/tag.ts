import { db } from "../prisma/db.js";

export async function createTag(name: string) {
  return await db.orm.public.Tag.create({
    name,
  });
}

export async function getTagById(id: number) {
  return await db.orm.public.Tag
    .select("id", "name")
    .where({ id })
    .first();
}

export async function updateTag(id: number, name: string) {
  return await db.orm.public.Tag
    .where({ id })
    .update({ name });
}

export async function deleteTag(id: number) {
  return await db.orm.public.Tag
    .where({ id })
    .delete();
}

export async function getAllTags() {
  return await db.orm.public.Tag
    .select("id", "name")
    .all();
}