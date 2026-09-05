import Fastify from "fastify";
import { userRoutes } from "./routes/user.js";
import { postRoutes } from "./routes/post.js";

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

    return app;
}