import fp from "fastify-plugin";
import fastifyJwt from "@fastify/jwt";

export default fp(async (app) => {

    const secret = process.env.JWT_SECRET;

    if (!secret || secret.trim().length === 0) {
        throw new Error("JWT_SECRET is required");
    }

    if (Buffer.byteLength(secret, "utf8") < 32) {
        throw new Error(
            "JWT_SECRET must contain at least 32 bytes"
        );
    }

    await app.register(fastifyJwt, {
        secret,

        sign: {
            algorithm: "HS256",
            expiresIn: "24h"
        },

        verify: {
            algorithms: ["HS256"],
            requiredClaims: ["exp"]
        }
    });
});