import "dotenv/config";
import { buildApp } from "./app.js";

const app = buildApp({
    closeResources: true,
});

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || "127.0.0.1";

const SHUTDOWN_TIMEOUT_MS = 30_000;

let shutdownPromise: Promise<void> | undefined;

function shutdown(
    reason: string,
    exitCode = 0
): Promise<void> {
    if (shutdownPromise) {
        return shutdownPromise;
    }

    shutdownPromise = (async () => {
        app.log.info(
            { reason },
            "Graceful shutdown started"
        );

        const timeout = setTimeout(() => {
            app.log.error(
                "Graceful shutdown deadline exceeded"
            );

            process.exit(1);
        }, SHUTDOWN_TIMEOUT_MS);

        try {
            await app.close();

            app.log.info(
                "Graceful shutdown completed"
            );

            process.exitCode = exitCode;
        } catch (error) {
            app.log.error(
                { err: error },
                "Graceful shutdown failed"
            );

            process.exitCode = 1;
        } finally {
            // Keep the deadline available if another
            // resource prevents the process from exiting.
            timeout.unref();
        }
    })();

    return shutdownPromise;
}

process.on("SIGINT", () => {
    void shutdown("SIGINT");
});

process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
});

async function start() {
    try {
        await app.listen({
            port,
            host,
        });
    } catch (error) {
        app.log.error(
            { err: error },
            "Application startup failed"
        );

        await shutdown("STARTUP_FAILURE", 1);
    }
}

void start();