import "dotenv/config";
import fp from "fastify-plugin";
import fastifyRateLimit from "@fastify/rate-limit";
import IORedis from "ioredis";

import type {
    FastifyInstance,
    onRequestAsyncHookHandler,
} from "fastify";

declare module "fastify" {
    interface FastifyInstance {
        checkRedisReadiness(): Promise<boolean>;
    }
}

export default fp(async (app) => {
    const redisUrl = process.env.REDIS_URL;

    if (!redisUrl) {
        throw new Error(
            "Missing REDIS_URL in environment configuration."
        );
    }

    const redis = new IORedis(redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        enableReadyCheck: true,
        connectTimeout: 2000,
        commandTimeout: 2000,
    });

    app.decorate(
        "checkRedisReadiness",
        async (): Promise<boolean> => {
            if (redis.status !== "ready") {
                return false;
            }

            try {
                return (await redis.ping()) === "PONG";
            } catch {
                return false;
            }
        }
    );

    redis.on("error", (error) => {
        app.log.error(
            { err: error },
            "Rate limiter Redis connection error"
        );
    });

    app.addHook("onClose", async () => {
        redis.disconnect();
    });

    try {
        await redis.connect();

        await app.register(fastifyRateLimit, {
            global: false,

            redis,

            nameSpace: "voca:rate-limit:",

            skipOnError: false,

            hook: "onRequest",

            keyGenerator: (request) => request.ip,
        });

        app.addHook("onRoute", (routeOptions) => {
            const config = routeOptions.config?.rateLimit;

            if (!config || typeof config !== "object") {
                return;
            }

            const hooks = routeOptions.onRequest;

            if (!Array.isArray(hooks) || hooks.length === 0) {
                throw new Error(
                    "Expected rate-limiting hook to be installed"
                );
            }

            const index = hooks.length - 1;

            const rateLimitHook =
                hooks[index] as onRequestAsyncHookHandler;

            hooks[index] = async function (
                this: FastifyInstance,
                request,
                reply
            ) {
                try {
                    await rateLimitHook.call(
                        this,
                        request,
                        reply
                    );
                } catch (error) {
                    const statusCode = (
                        error as { statusCode?: number } | null
                    )?.statusCode;

                    // Preserve legitimate rate-limit responses.
                    if (statusCode === 429 || statusCode === 403) {
                        throw error;
                    }

                    request.log.error(
                        { err: error },
                        "Rate-limiting operation failed"
                    );

                    return reply.code(503).send({
                        error: "Service Unavailable",
                        message:
                            "Authentication temporarily unavailable",
                    });
                }
            };
        });
    } catch (error) {
        redis.disconnect();
        throw error;
    }
});