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
import { tagRoutes } from "./routes/tag.js";
import { postTagRoutes } from "./routes/postTag.js";
import { reportRoutes } from "./routes/report.js";
import { moderationActionRoutes } from "./routes/moderationAction.js";
import authPlugin from "./plugins/auth.js";
import { authRoutes } from "./routes/auth.js";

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
    app.register(tagRoutes);
    app.register(postTagRoutes);
    app.register(reportRoutes);
    app.register(moderationActionRoutes);
    app.register(authPlugin);
    app.register(authRoutes);

    return app;
}