import { db } from "../prisma/db.js";

export async function createUser(
    username: string,
    email: string,
    password: string
) {
    return await db.orm.public.User.create({
        username,
        email,
        password
    });
}

export async function getUserById(id: number) {
    return await db.orm.public.User
        .select("id", "username")
        .where({ id })
        .first();
}

export async function getUserByEmail(email: string) {
    return await db.orm.public.User
        .select("id", "email", "username", "password")
        .where({ email })
        .first();
}

export async function updateUser(
    id: number,
    username: string
) {
    await db.orm.public.User
        .where({ id })
        .update({ username });

    return await getUserById(id);
}

export async function deleteUser(id: number) {
    return await db.orm.public.User
        .where({ id })
        .delete();
}

export async function searchPublicUsers(username: string) {
    return await db.orm.public.User
        .select("id", "username")
        .where({ username })
        .all();
}