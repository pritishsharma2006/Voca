import Fastify from "fastify";
import { userRoutes } from "./routes/user.js";
import { postRoutes } from "./routes/post.js";
import { audioRoutes } from "./routes/audio.js";
import { commentRoutes } from "./routes/comment.js";

export function buildApp() {
    const app = Fastify({
        logger: true,
    });

    app.get("/health", async () => {
        return {
            status: "ok",
        };
    });

    app.register(userRoutes);
    app.register(postRoutes);
    app.register(audioRoutes);
    app.register(commentRoutes);

    return app;
}