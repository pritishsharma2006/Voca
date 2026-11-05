
import type { FastifyInstance } from "fastify";
import { PassThrough } from "node:stream";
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
import { audioStorage } from "../services/audio-storage-instance.js";
import { getAudioDuration } from "../services/media.js";

type AuthenticatedUser = {
  userId: number;
  username: string;
};

export async function audioRoutes(app: FastifyInstance) {
  // CREATE — authenticated users only; upload audio to R2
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

      const r2Stream = new PassThrough();
      const probeStream = new PassThrough();

      let uploadedKey: string | undefined;
      let uploadLimitExceeded = false;

      const abortStreams = () => {
        if (!file.file.destroyed) {
          file.file.destroy();
        }

        if (!r2Stream.destroyed) {
          r2Stream.destroy();
        }

        if (!probeStream.destroyed) {
          probeStream.destroy();
        }
      };

      file.file.once("error", abortStreams);

      file.file.once("limit", () => {
        uploadLimitExceeded = true;
        abortStreams();
      });

      try {
        const uploadPromise = audioStorage
          .uploadAudio({
            body: r2Stream,
            contentType: file.mimetype,
          })
          .catch((error) => {
            abortStreams();
            throw error;
          });

        const durationPromise = getAudioDuration(probeStream).catch(
          (error) => {
            abortStreams();
            throw error;
          }
        );

        file.file.pipe(r2Stream);
        file.file.pipe(probeStream);

        const [uploadResult, durationResult] = await Promise.allSettled([
          uploadPromise,
          durationPromise,
        ]);

        if (uploadLimitExceeded || file.file.truncated) {
          throw new Error("Audio file exceeds the upload limit");
        }

        if (uploadResult.status === "fulfilled") {
          uploadedKey = uploadResult.value.key;
        }

        if (uploadResult.status === "rejected") {
          throw uploadResult.reason;
        }

        if (durationResult.status === "rejected") {
          throw durationResult.reason;
        }

        const audio = await createAudio({
          storageProvider: "r2",
          storageKey: uploadResult.value.key,
          length: durationResult.value,
          userId,
        });

        uploadedKey = undefined;

        return reply.code(201).send({
          id: audio.id,
          length: audio.length,
        });
      } catch (error) {
        request.log.error(error, "Audio upload failed");

        abortStreams();

        if (uploadedKey) {
          try {
            await audioStorage.deleteAudio(uploadedKey);
          } catch (cleanupError) {
            request.log.error(
              cleanupError,
              "Failed to clean up uploaded R2 audio"
            );
          }
        }

        if (
          uploadLimitExceeded ||
          (error instanceof Error &&
            error.message === "Audio file exceeds the upload limit")
        ) {
          return reply.code(413).send({
            error: "Audio file exceeds the upload limit",
          });
        }

        if (
          error instanceof Error &&
          error.message === "Invalid audio duration"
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

      try {
        if (audio.storageProvider === "r2") {
          if (!audio.storageKey) {
            request.log.error(
              { audioId: id },
              "R2 storage key is missing"
            );

            return reply.code(500).send({
              error: "Audio storage configuration is invalid",
            });
          }

          const audioRef = await audioStorage.generateSignedPlaybackUrl(
            audio.storageKey,
            { expiresIn: 3600 }
          );

          return reply.code(200).send({
            id: audio.id,
            audioRef,
            length: audio.length,
          });
        }

        return reply.code(200).send(audio);
      } catch (error) {
        request.log.error(
          error,
          "Failed to generate audio playback URL"
        );

        return reply.code(502).send({
          error: "Failed to generate audio playback URL",
        });
      }
    }
  );

  // DELETE — audio owner only; remove asset from its storage provider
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

      try {
        if (audio.storageProvider === "r2") {
          if (!audio.storageKey) {
            return reply.code(409).send({
              error: "Cannot delete audio: R2 storage key is missing",
            });
          }

          await audioStorage.deleteAudio(audio.storageKey);
        } else {
          if (!audio.cloudinaryPublicId) {
            return reply.code(409).send({
              error: "Cannot delete audio: Cloudinary public ID is missing",
            });
          }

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
        }
      } catch (error) {
        request.log.error(
          { error, audioId: id },
          "Audio asset deletion failed"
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
          "Audio asset deleted but database deletion failed"
        );

        return reply.code(500).send({
          error: "Audio storage was deleted, but database cleanup failed",
        });
      }

      return reply.code(204).send();
    }
  );
}
