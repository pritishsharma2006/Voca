import { db } from "../prisma/db";

export async function createPost(
    userId: number,
    audioId: number,
    status: string,
    visibility: string,
){
    return await db.orm.public.Post.create({
        userId: userId,
        audioId: audioId,
        status: status,
        visibility: visibility
    })
}

export async function getPostById(
    id:number
){
    return await db.orm.public.Post
            .select("id","userId","audioId","status","visibility")
            .where({id})
            .first();
}

export async function getPosts(){
    return await db.orm.public.Post
            .select("id","userId","audioId","status","visibility")
            .limit(2)
            .orderBy((p) => p.createdAt.desc())
            .all();
}