import type { FastifyInstance } from "fastify";
import argon2 from "argon2";

import {
    createUser,
    getUserByEmail
} from "../data/user.js";

import { authenticate } from "../plugins/authenticate.js";

import {
    validateUsername,
    normalizeEmail,
    validateRegistrationPassword,
    validateLoginPassword,
    isRequestObject
} from "../utils/auth-validation.js";

import {
    isUniqueConstraintViolation
} from "../utils/database-errors.js";

export async function authRoutes(app: FastifyInstance) {

    // REGISTER
    app.post("/auth/register", {
        config: {
            rateLimit: {
                max: 5,
                timeWindow: 15 * 60 * 1000,
            },
        },
    }, async (request, reply) => {

        if (!isRequestObject(request.body)) {
            return reply.code(400).send({
                error: "Invalid request body"
            });
        }

        const username = validateUsername(
            request.body.username
        );

        const email = normalizeEmail(
            request.body.email
        );

        const password = request.body.password;

        if (!username) {
            return reply.code(400).send({
                error: "Invalid username",
                message:
                    "Username must contain 3-30 letters, numbers or underscores"
            });
        }

        if (!email) {
            return reply.code(400).send({
                error: "Invalid email"
            });
        }

        if (!validateRegistrationPassword(password)) {
            return reply.code(400).send({
                error: "Invalid password",
                message:
                    "Password must contain 15-128 characters"
            });
        }

        const existingUser = await getUserByEmail(email);

        if (existingUser) {
            return reply.code(409).send({
                error: "User already exists"
            });
        }

        const hashedPassword = await argon2.hash(password);

        try {
            const user = await createUser(
                username,
                email,
                hashedPassword
            );

            return reply.code(201).send({
                id: user.id,
                username: user.username,
                email: user.email,
                verifiedStatus: user.verifiedStatus
            });

        } catch (error) {

            if (
                isUniqueConstraintViolation(
                    error,
                    "user_email_key"
                )
            ) {
                return reply.code(409).send({
                    error: "User already exists"
                });
            }

            if (
                isUniqueConstraintViolation(
                    error,
                    "user_username_key"
                )
            ) {
                return reply.code(409).send({
                    error: "Username already exists"
                });
            }

            throw error;
        }
    });

    // LOGIN
    app.post("/auth/login", {
        config: {
            rateLimit: {
                max: 10,
                timeWindow: 60 * 1000,
            },
        },
    }, async (request, reply) => {

        if (!isRequestObject(request.body)) {
            return reply.code(400).send({
                error: "Invalid request body"
            });
        }

        const email = normalizeEmail(
            request.body.email
        );

        const password = request.body.password;

        if (!email || !validateLoginPassword(password)) {
            return reply.code(400).send({
                error: "Invalid email or password format"
            });
        }

        const user = await getUserByEmail(email);

        if (!user) {
            return reply.code(401).send({
                error: "Invalid email or password"
            });
        }

        const validPassword = await argon2.verify(
            user.password,
            password
        );

        if (!validPassword) {
            return reply.code(401).send({
                error: "Invalid email or password"
            });
        }

        const token = await app.jwt.sign({
            userId: user.id,
            username: user.username
        });

        return reply.code(200).send({ token });
    });

    // CURRENT USER
    app.get("/auth/me", {
        preHandler: authenticate
    }, async (request, reply) => {

        return reply.code(200).send({
            user: request.user
        });
    });
}