
import { randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export interface S3Sender {
  send(command: unknown): Promise<unknown>;
}

export interface AudioUpload {
  body: Readable | Uint8Array;
  contentType?: string;
}

export interface AudioUploadResult {
  key: string;
  contentType: string;
}

export interface SignedUrlOptions {
  expiresIn?: number;
}

export interface AudioStorage {
  uploadAudio(input: AudioUpload): Promise<AudioUploadResult>;

  generateSignedPlaybackUrl(
    key: string,
    options?: SignedUrlOptions
  ): Promise<string>;

  deleteAudio(key: string): Promise<void>;
}

export type SignedUrlFactory = (
  client: S3Sender,
  command: GetObjectCommand,
  options: { expiresIn: number }
) => Promise<string>;

export interface UploadObjectParams {
  Bucket: string;
  Key: string;
  Body: Readable | Uint8Array;
  ContentType: string;
}

export type UploadFactory = (
  client: S3Sender,
  params: UploadObjectParams
) => Promise<void>;

export class StorageError extends Error {
  constructor(
    message: string,
    public readonly operation: "upload" | "signed-url" | "delete",
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "StorageError";
  }
}

export class R2AudioStorage implements AudioStorage {
  private readonly signUrl: SignedUrlFactory;
  private readonly uploadObject: UploadFactory;

  constructor(
    private readonly sender: S3Sender,
    private readonly bucketName: string,
    signUrlFactory?: SignedUrlFactory,
    uploadFactory?: UploadFactory
  ) {
    this.signUrl =
      signUrlFactory ??
      ((client, command, options) =>
        getSignedUrl(client as unknown as S3Client, command, options));

    this.uploadObject =
      uploadFactory ??
      (async (client, params) => {
        const upload = new Upload({
          client: client as unknown as S3Client,
          params,
          queueSize: 2,
          partSize: 5 * 1024 * 1024,
          leavePartsOnError: false,
        });

        await upload.done();
      });
  }

  async uploadAudio(input: AudioUpload): Promise<AudioUploadResult> {
    if (!input.body) {
      throw new StorageError("Audio upload body is required", "upload");
    }

    const contentType = this.normalizeAudioContentType(input.contentType);
    const key = this.createObjectKey();

    try {
      await this.uploadObject(this.sender, {
        Bucket: this.bucketName,
        Key: key,
        Body: input.body,
        ContentType: contentType,
      });

      return { key, contentType };
    } catch (error) {
      throw new StorageError(
        "Failed to upload audio to R2",
        "upload",
        { cause: error }
      );
    }
  }

  async generateSignedPlaybackUrl(
    key: string,
    options: SignedUrlOptions = {}
  ): Promise<string> {
    this.validateObjectKey(key, "signed-url");

    const expiresIn = options.expiresIn ?? 3600;

    if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > 604800) {
      throw new StorageError(
        "Signed URL expiry must be between 1 and 604800 seconds",
        "signed-url"
      );
    }

    try {
      return await this.signUrl(
        this.sender,
        new GetObjectCommand({
          Bucket: this.bucketName,
          Key: key,
        }),
        { expiresIn }
      );
    } catch (error) {
      throw new StorageError(
        "Failed to generate R2 playback URL",
        "signed-url",
        { cause: error }
      );
    }
  }

  async deleteAudio(key: string): Promise<void> {
    this.validateObjectKey(key, "delete");

    try {
      await this.sender.send(
        new DeleteObjectCommand({
          Bucket: this.bucketName,
          Key: key,
        })
      );
    } catch (error) {
      throw new StorageError(
        "Failed to delete audio from R2",
        "delete",
        { cause: error }
      );
    }
  }

  private createObjectKey(): string {
    return `audio/${randomUUID()}`;
  }

  private normalizeAudioContentType(contentType?: string): string {
    const normalized = contentType?.split(";", 1)[0]?.trim().toLowerCase();

    if (normalized?.startsWith("audio/")) {
      return normalized;
    }

    return "application/octet-stream";
  }

  private validateObjectKey(
    key: string,
    operation: "signed-url" | "delete"
  ): void {
    const validKey =
      /^audio\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (!validKey.test(key)) {
      throw new StorageError("Invalid R2 audio object key", operation);
    }
  }
}
