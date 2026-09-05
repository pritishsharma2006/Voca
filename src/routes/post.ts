import type { FastifyInstance } from "fastify";
import { createPost, getPostById, getPosts } from "../data/post";

export async function postRoutes(app:FastifyInstance){
    app.post<{
        Body:{
            userId:number,
            audioId:number,
            status:string,
            visibility:string
        }
    }>("/posts",async (request,reply)=>{
        const {userId,audioId,status,visibility} = request.body;
        const post = await createPost(userId,audioId,status,visibility);

        return reply.code(201).send({
            userId: post.userId,
            audioId: post.audioId,
            status: post.status,
            visibility: post.visibility
        });
    })

    app.get<{
        Params: {id:string}
    }>("/posts/:id",async (request,reply)=>{
        const id: number = Number(request.params.id);
        const post = await getPostById(id);
        if(!post){
            return reply.code(404).send({
                error:"Post Not Found"
            })
        }

        return reply.code(200).send({
            id:post.id,
            userId:post.userId,
            audioId:post.audioId,
            status:post.status,
            visibility:post.visibility
        }) ;
    })

    app.get("/posts", async ()=>{
            const posts = await getPosts()
            return posts;
    })
}