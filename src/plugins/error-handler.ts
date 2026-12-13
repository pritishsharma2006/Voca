import fp from "fastify-plugin";

export default fp(async (app) => {
    app.setErrorHandler((error, request, reply) => {
        const candidate =
            typeof error === "object" && error !== null
                ? error
                : {};

        const rawStatusCode =
            "statusCode" in candidate
                ? candidate.statusCode
                : undefined;

        const statusCode =
            typeof rawStatusCode === "number" &&
            Number.isInteger(rawStatusCode) &&
            rawStatusCode >= 400 &&
            rawStatusCode <= 599
                ? rawStatusCode
                : 500;

        // Preserve legitimate client errors.
        if (statusCode < 500) {
            const name =
                "name" in candidate &&
                typeof candidate.name === "string"
                    ? candidate.name
                    : "Request Error";

            const message =
                "message" in candidate &&
                typeof candidate.message === "string"
                    ? candidate.message
                    : "Invalid request";

            return reply.code(statusCode).send({
                statusCode,
                error: name,
                message,
            });
        }

        // Log internal details on the server.
        request.log.error(
            {
                err: error,
                statusCode,
            },
            "Request failed"
        );

        if (statusCode === 503) {
            return reply.code(503).send({
                statusCode: 503,
                error: "Service Unavailable",
                message: "Service temporarily unavailable",
            });
        }

        // Never expose unexpected internal error details.
        return reply.code(500).send({
            statusCode: 500,
            error: "Internal Server Error",
            message: "An unexpected error occurred",
        });
    });
});