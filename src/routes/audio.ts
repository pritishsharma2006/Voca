
import type { FastifyInstance } from "fastify";
import { Readable } from "node:stream";
import cloudinary from "../config/cloudinary.js";
import {
  createAudio,
  getAudioById,
  getPublicAudioById,
  getDraftAudios,
  isAudioAttachedToPost,
  deleteAudio,
} from "../data/audio.js";
import { authenticate } from "../plugins/authenticate.js";

type AuthenticatedUser = {
  userId: number;
  username: string;
};

type CloudinaryUploadResult = {
  secure_url: string;
  public_id: string;
  duration?: number;
};

export async function audioRoutes(app: FastifyInstance) {
  // CREATE — authenticated users only; upload audio to Cloudinary
  app.post(
    "/audio",
    { preHandler: authenticate },
    async (request, reply) => {
      const { userId } = request.user as AuthenticatedUser;

      let file;

      try {
        file = await request.file();
      } catch {
        return reply.code(400).send({ error: "Invalid upload" });
      }

      if (!file) {
        return reply.code(400).send({ error: "Audio file is required" });
      }

      if (!file.mimetype.startsWith("audio/")) {
        file.file.resume();
        return reply.code(400).send({
          error: "Only audio files are allowed",
        });
      }

      let uploadedPublicId: string | undefined;

      try {
        const result = await new Promise<CloudinaryUploadResult>(
          (resolve, reject) => {
            const upload = cloudinary.uploader.upload_stream(
              {
                resource_type: "video",
                folder: "voca/audio",
              },
              (error, result) => {
                if (error) {
                  reject(error);
                } else if (result) {
                  resolve(result);
                } else {
                  reject(new Error("Cloudinary returned no result"));
                }
              }
            );

            file.file.once("limit", () => {
              upload.destroy(
                new Error("Audio file exceeds the upload limit")
              );
            });

            const source = Readable.from(
              (async function* () {
                for await (const chunk of file.file) {
                  yield chunk;
                }
              })()
            );

            source.once("error", (error) => {
              upload.destroy(error);
            });

            upload.once("error", () => {
              source.destroy();
            });

            source.pipe(upload);
          }
        );

        uploadedPublicId = result.public_id;

        if (file.file.truncated) {
          throw new Error("Audio file exceeds the upload limit");
        }

        if (
          typeof result.duration !== "number" ||
          !Number.isFinite(result.duration) ||
          result.duration <= 0
        ) {
          throw new Error("INVALID_AUDIO_DURATION");
        }

        const audio = await createAudio(
          result.secure_url,
          result.public_id,
          Math.round(result.duration),
          userId
        );

        // Database record created; the asset should now be retained.
        uploadedPublicId = undefined;

        return reply.code(201).send({
          id: audio.id,
          audioRef: audio.audioRef,
          length: audio.length,
        });
      } catch (error) {
        request.log.error(error, "Audio upload failed");

        if (uploadedPublicId) {
          try {
            await cloudinary.uploader.destroy(uploadedPublicId, {
              resource_type: "video",
            });
          } catch (cleanupError) {
            request.log.error(
              cleanupError,
              "Failed to clean up uploaded audio"
            );
          }
        }

        if (
          error instanceof Error &&
          error.message === "Audio file exceeds the upload limit"
        ) {
          return reply.code(413).send({
            error: "Audio file exceeds the upload limit",
          });
        }

        if (
          error instanceof Error &&
          error.message === "INVALID_AUDIO_DURATION"
        ) {
          return reply.code(422).send({
            error: "Could not determine audio duration",
          });
        }

        return reply.code(500).send({
          error: "Audio upload failed",
        });
      }
    }
  );

  // READ DRAFTS — authenticated users can retrieve their own drafts
  app.get(
    "/audio/drafts",
    { preHandler: authenticate },
    async (request, reply) => {
      const { userId } = request.user as AuthenticatedUser;

      const drafts = await getDraftAudios(userId);

      return reply.code(200).send(drafts);
    }
  );

  // READ — retrieve only public-safe audio metadata for public posts
  app.get<{ Params: { id: string } }>(
    "/audio/:id",
    async (request, reply) => {
      const id = Number(request.params.id);

      if (!Number.isSafeInteger(id) || id <= 0) {
        return reply.code(400).send({ error: "Bad Request" });
      }

      const audio = await getPublicAudioById(id);

      if (!audio) {
        return reply.code(404).send({ error: "Audio Not Found" });
      }

      return reply.code(200).send(audio);
    }
  );

  // DELETE — audio owner only; remove Cloudinary asset and database record
  app.delete<{ Params: { id: string } }>(
    "/audio/:id",
    { preHandler: authenticate },
    async (request, reply) => {
      const id = Number(request.params.id);

      if (!Number.isSafeInteger(id) || id <= 0) {
        return reply.code(400).send({ error: "Bad Request" });
      }

      const audio = await getAudioById(id);

      if (!audio) {
        return reply.code(404).send({ error: "Audio Not Found" });
      }

      const { userId } = request.user as AuthenticatedUser;

      if (audio.userId !== userId) {
        return reply.code(403).send({ error: "Forbidden" });
      }

      const attachedToPost = await isAudioAttachedToPost(id);

      if (attachedToPost) {
        return reply.code(409).send({
          error: "Cannot delete audio attached to a post",
        });
      }

      if (!audio.cloudinaryPublicId) {
        return reply.code(409).send({
          error: "Cannot delete audio: Cloudinary public ID is missing",
        });
      }

      try {
        const result = await cloudinary.uploader.destroy(
          audio.cloudinaryPublicId,
          { resource_type: "video" }
        );

        if (result.result !== "ok" && result.result !== "not found") {
          request.log.error(
            { result, audioId: id },
            "Cloudinary asset deletion failed"
          );

          return reply.code(502).send({
            error: "Failed to delete audio from storage",
          });
        }
      } catch (error) {
        request.log.error(
          { error, audioId: id },
          "Cloudinary asset deletion failed"
        );

        return reply.code(502).send({
          error: "Failed to delete audio from storage",
        });
      }

      try {
        await deleteAudio(id);
      } catch (error) {
        request.log.error(
          { error, audioId: id },
          "Cloudinary asset deleted but database deletion failed"
        );

        return reply.code(500).send({
          error: "Audio storage was deleted, but database cleanup failed",
        });
      }

      return reply.code(204).send();
    }
  );
}
