import type { FastifyInstance } from "fastify";
import { pgPool } from "../config/postgres.js";

async function checkPostgresReadiness(): Promise<boolean> {
    let client;

    try {
        client = await pgPool.connect();

        await client.query("BEGIN");

        await client.query(
            "SET LOCAL statement_timeout = '2000ms'"
        );

        await client.query("SELECT 1");

        await client.query("COMMIT");

        return true;
    } catch {
        if (client) {
            try {
                await client.query("ROLLBACK");
            } catch {
                client.release(true);
                client = undefined;
            }
        }

        return false;
    } finally {
        client?.release();
    }
}

export async function healthRoutes(
    app: FastifyInstance
) {
    app.get("/health", async () => ({
        status: "ok",
    }));

    app.get("/ready", async (_request, reply) => {
        const [postgresReady, redisReady] =
            await Promise.all([
                checkPostgresReadiness(),
                app.checkRedisReadiness(),
            ]);

        const ready = postgresReady && redisReady;

        return reply.code(ready ? 200 : 503).send({
            status: ready ? "ready" : "not_ready",

            checks: {
                postgres: postgresReady ? "up" : "down",
                redis: redisReady ? "up" : "down",
            },
        });
    });
}