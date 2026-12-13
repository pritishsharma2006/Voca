import Fastify from "fastify";
import multipart from "@fastify/multipart";

import authPlugin from "./plugins/auth.js";
import rateLimitPlugin from "./plugins/rate-limit.js";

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
import { authRoutes } from "./routes/auth.js";
import { db } from "./prisma/db.js";
import { pgPool } from "./config/postgres.js";
import { r2 } from "./config/r2.js";
import errorHandlerPlugin from "./plugins/error-handler.js";
import { healthRoutes } from "./routes/health.js";

export function buildApp(
    options: { closeResources?: boolean } = {}
) {
    const app = Fastify({
        logger: true,
        forceCloseConnections: "idle",
    });

    let shuttingDown = false;

    app.addHook("preClose", async () => {
        shuttingDown = true;
    });

    app.addHook("onSend", async (_request, reply, payload) => {
        if (shuttingDown) {
            reply.header("Connection", "close");
        }

        return payload;
    });

    if (options.closeResources) {
        app.addHook("onClose", async () => {
            app.log.info("Closing application resources");

            const resources = [
                {
                    name: "Prisma runtime",
                    close: async () => {
                        await db.close();
                    },
                },
                {
                    name: "PostgreSQL pool",
                    close: async () => {
                        await pgPool.end();
                    },
                },
                {
                    name: "R2 client",
                    close: async () => {
                        r2.destroy();
                    },
                },
            ];

            const results = await Promise.allSettled(
                resources.map(async (resource) => {
                    await resource.close();

                    app.log.info(
                        { resource: resource.name },
                        "Resource closed"
                    );
                })
            );

            const failures: unknown[] = [];

            results.forEach((result, index) => {
                if (result.status === "rejected") {
                    failures.push(result.reason);

                    app.log.error(
                        {
                            err: result.reason,
                            resource: resources[index]?.name,
                        },
                        "Resource cleanup failed"
                    );
                }
            });

            if (failures.length > 0) {
                throw new AggregateError(
                    failures,
                    "Application resource cleanup failed"
                );
            }
        });
    }
    // Register plugins before dependent routes.
    app.register(errorHandlerPlugin);
    app.register(authPlugin);
    app.register(rateLimitPlugin);

    app.register(multipart, {
        limits: {
            files: 1,
            fileSize: 20 * 1024 * 1024,
        },
    });

    app.register(healthRoutes);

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
    app.register(authRoutes);

    return app;
}