import { db } from '../prisma/db';

export async function createUser(
    username: string,
    email: string,
    password: string
){
        return await db.orm.public.User.create({
            username: username,
            email: email,
            password: password
        });
} 

export async function getUserById(
    id: number
){
    return await db.orm.public.User
        .select("id","username","email")
        .where({id})
        .first();
}

export async function getUserByEmail(
    email: string
){
    return await db.orm.public.User
        .select("id","email","username","password")
        .where({email})
        .first();
}

export async function updateUser(
    id:number,
    username: string
){
    return await db.orm.public.User
        .where({id})
        .update({username});
}

export async function deleteUser(
    id: number
){
    return await db.orm.public.User
        .where({id})
        .delete();
}

