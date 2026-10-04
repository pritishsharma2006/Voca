import Fastify from "fastify";
import { userRoutes } from "./routes/user.js";
import { postRoutes } from "./routes/post.js";
import { audioRoutes } from "./routes/audio.js";
import { commentRoutes } from "./routes/comment.js";
import { bookmarkRoutes } from "./routes/bookmark.js";
import { followRoutes } from "./routes/follow.js";
import { reshareRoutes } from "./routes/reshare.js";
import { categoryRoutes } from "./routes/category.js";
import { postCategoryRoutes } from "./routes/postCategory.js";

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
    app.register(bookmarkRoutes);
    app.register(followRoutes);
    app.register(reshareRoutes);
    app.register(categoryRoutes);
    app.register(postCategoryRoutes);

    return app;
}