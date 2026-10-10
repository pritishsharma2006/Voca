import type { FastifyInstance } from "fastify";
import argon2 from "argon2";
import { createUser, getUserByEmail } from "../data/user.js";
import { authenticate } from "../plugins/authenticate.js";

export async function authRoutes(app: FastifyInstance) {
  app.post("/auth/register", async (request, reply) => {
    const { username, email, password } = request.body as {
      username: string;
      email: string;
      password: string;
    };

    const existingUser = await getUserByEmail(email);

    if (existingUser) {
      return reply.code(409).send({
        error: "User already exists",
      });
    }

    const hashedPassword = await argon2.hash(password);

    const user = await createUser(
      username,
      email,
      hashedPassword
    );

    return reply.code(201).send({
      id: user.id,
      username: user.username,
      email: user.email,
      verifiedStatus: user.verifiedStatus,
    });
  });

  app.post("/auth/login", async (request, reply) => {
  const { email, password } = request.body as {
    email: string;
    password: string;
  };

  const user = await getUserByEmail(email);

  if (!user) {
    return reply.code(401).send({
      error: "Invalid email or password",
    });
  }

  const validPassword = await argon2.verify(
    user.password,
    password
  );

  if (!validPassword) {
    return reply.code(401).send({
      error: "Invalid email or password",
    });
  }

  const token = await app.jwt.sign({
    userId: user.id,
    username: user.username,
  });

  return reply.code(200).send({
    token,
  });
});

  app.get(
  "/auth/me",
  { preHandler: authenticate },
  async (request, reply) => {
    return reply.code(200).send({
      user: request.user,
    });
  }
  );
}