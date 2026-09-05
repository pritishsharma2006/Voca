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

export async function getPosts(
    limit:number,
    offset:number
){
    const rows = await db.orm.public.Post
    .select("id","userId","audioId","status","visibility")
    .limit(limit + 1)
    .offset(offset)
    .orderBy((p) => p.createdAt.desc())
    .all();

    let hasMore = false;

    if (rows.length > limit) {
        hasMore = true;
    }
    const posts = rows.slice(0, limit);
    
    return {posts,hasMore}
}