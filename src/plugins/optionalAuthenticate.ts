import type { FastifyReply, FastifyRequest } from "fastify";

export async function optionalAuthenticate(
  request: FastifyRequest,
  reply: FastifyReply
) {
  const authorization = request.headers.authorization;

  // No token: continue as a guest.
  if (!authorization) {
    return;
  }

  // Token supplied: it must be valid.
  try {
    await request.jwtVerify();
  } catch {
    return reply.code(401).send({
      error: "Unauthorized",
      message: "Invalid authentication token",
    });
  }
}