import { db } from "../prisma/db.js";

export async function createCategory(name: string) {
  return await db.orm.public.Category.create({
    name,
  });
}

export async function getCategoryById(id: number) {
  return await db.orm.public.Category
    .select("id", "name")
    .where({ id })
    .first();
}

export async function updateCategory(id: number, name: string) {
  return await db.orm.public.Category
    .where({ id })
    .update({ name });
}

export async function deleteCategory(id: number) {
  return await db.orm.public.Category
    .where({ id })
    .delete();
}

export async function getAllCategories() {
  return await db.orm.public.Category
    .select("id", "name")
    .all();
}