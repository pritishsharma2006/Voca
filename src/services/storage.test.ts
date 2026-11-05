
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";

import {
  R2AudioStorage,
  StorageError,
  type S3Sender,
  type UploadFactory,
} from "./storage.js";

function createSender() {
  const commands: unknown[] = [];

  const sender: S3Sender = {
    async send(command: unknown) {
      commands.push(command);
      return {};
    },
  };

  return { sender, commands };
}

const mockUploadFactory: UploadFactory = async (client, params) => {
  await client.send(new PutObjectCommand(params));
};

const validKey = "audio/550e8400-e29b-41d4-a716-446655440000";

test("uploadAudio streams the body to R2 and sets content type", async () => {
  const { sender, commands } = createSender();

  const storage = new R2AudioStorage(
    sender,
    "test-bucket",
    undefined,
    mockUploadFactory
  );

  const body = Readable.from(["audio-data"]);

  const result = await storage.uploadAudio({
    body,
    contentType: "audio/mpeg; charset=binary",
  });

  assert.match(
    result.key,
    /^audio\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  );

  assert.equal(result.contentType, "audio/mpeg");
  assert.equal(commands.length, 1);

  const command = commands[0] as PutObjectCommand;

  assert.ok(command instanceof PutObjectCommand);
  assert.equal(command.input.Bucket, "test-bucket");
  assert.equal(command.input.Key, result.key);
  assert.equal(command.input.Body, body);
  assert.equal(command.input.ContentType, "audio/mpeg");
});

test("uploadAudio generates unique keys and masks unsupported types", async () => {
  const { sender } = createSender();

  const storage = new R2AudioStorage(
    sender,
    "test-bucket",
    undefined,
    mockUploadFactory
  );

  const first = await storage.uploadAudio({
    body: new Uint8Array([1]),
    contentType: "text/plain",
  });

  const second = await storage.uploadAudio({
    body: new Uint8Array([2]),
  });

  assert.notEqual(first.key, second.key);
  assert.equal(first.contentType, "application/octet-stream");
  assert.equal(second.contentType, "application/octet-stream");
});

test("uploadAudio wraps R2 failures", async () => {
  const sender: S3Sender = {
    async send() {
      throw new Error("network failure");
    },
  };

  const storage = new R2AudioStorage(
    sender,
    "test-bucket",
    undefined,
    mockUploadFactory
  );

  await assert.rejects(
    storage.uploadAudio({
      body: new Uint8Array([1]),
      contentType: "audio/wav",
    }),
    (error: unknown) =>
      error instanceof StorageError &&
      error.operation === "upload" &&
      error.message === "Failed to upload audio to R2"
  );
});

test("generateSignedPlaybackUrl creates a temporary GetObject URL", async () => {
  const { sender } = createSender();

  let receivedCommand: GetObjectCommand | undefined;
  let receivedExpiry: number | undefined;

  const storage = new R2AudioStorage(
    sender,
    "test-bucket",
    async (_client, command, options) => {
      receivedCommand = command;
      receivedExpiry = options.expiresIn;
      return "https://signed.example/audio";
    }
  );

  const url = await storage.generateSignedPlaybackUrl(validKey, {
    expiresIn: 900,
  });

  assert.equal(url, "https://signed.example/audio");
  assert.ok(receivedCommand instanceof GetObjectCommand);
  assert.equal(receivedCommand.input.Bucket, "test-bucket");
  assert.equal(receivedCommand.input.Key, validKey);
  assert.equal(receivedExpiry, 900);
});

test("signed URL generation validates expiry and wraps failures", async () => {
  const { sender } = createSender();

  const storage = new R2AudioStorage(
    sender,
    "test-bucket",
    async () => {
      throw new Error("presigner failure");
    }
  );

  await assert.rejects(
    storage.generateSignedPlaybackUrl(validKey, { expiresIn: 0 }),
    StorageError
  );

  await assert.rejects(
    storage.generateSignedPlaybackUrl(validKey),
    (error: unknown) =>
      error instanceof StorageError &&
      error.operation === "signed-url" &&
      error.message === "Failed to generate R2 playback URL"
  );
});

test("deleteAudio sends DeleteObjectCommand", async () => {
  const { sender, commands } = createSender();

  const storage = new R2AudioStorage(sender, "test-bucket");

  await storage.deleteAudio(validKey);

  assert.equal(commands.length, 1);

  const command = commands[0] as DeleteObjectCommand;

  assert.ok(command instanceof DeleteObjectCommand);
  assert.equal(command.input.Bucket, "test-bucket");
  assert.equal(command.input.Key, validKey);
});

test("deleteAudio wraps R2 failures and rejects invalid keys", async () => {
  const sender: S3Sender = {
    async send() {
      throw new Error("delete failure");
    },
  };

  const storage = new R2AudioStorage(sender, "test-bucket");

  await assert.rejects(
    storage.deleteAudio("other/test-key"),
    StorageError
  );

  await assert.rejects(
    storage.deleteAudio(validKey),
    (error: unknown) =>
      error instanceof StorageError &&
      error.operation === "delete" &&
      error.message === "Failed to delete audio from R2"
  );
});

test("uploadAudio handles a large stream incrementally", async () => {
  const totalChunks = 1000;
  const chunkSize = 64 * 1024;
  let consumedChunks = 0;

  const body = new Readable({
    objectMode: false,
    read() {
      if (consumedChunks >= totalChunks) {
        this.push(null);
        return;
      }

      consumedChunks++;
      this.push(Buffer.alloc(chunkSize));
    },
  });

  const commands: unknown[] = [];

  const sender: S3Sender = {
    async send(command: unknown) {
      commands.push(command);

      const uploadCommand = command as PutObjectCommand;
      const stream = uploadCommand.input.Body as Readable;

      for await (const chunk of stream) {
        // Consume each chunk without buffering the entire stream.
      }

      return {};
    },
  };

  const storage = new R2AudioStorage(
    sender,
    "test-bucket",
    undefined,
    mockUploadFactory
  );

  const result = await storage.uploadAudio({
    body,
    contentType: "audio/mpeg",
  });

  assert.equal(consumedChunks, totalChunks);
  assert.equal(commands.length, 1);
  assert.match(result.key, /^audio\/[0-9a-f-]{36}$/i);
});

test("generateSignedPlaybackUrl accepts expiry boundary values", async () => {
  const acceptedExpiries: number[] = [];

  const storage = new R2AudioStorage(
    createSender().sender,
    "test-bucket",
    async (_client, _command, options) => {
      acceptedExpiries.push(options.expiresIn);
      return "https://example.com/audio";
    }
  );

  await storage.generateSignedPlaybackUrl(validKey, {
    expiresIn: 1,
  });

  await storage.generateSignedPlaybackUrl(validKey, {
    expiresIn: 604800,
  });

  assert.deepEqual(acceptedExpiries, [1, 604800]);

  await assert.rejects(
    storage.generateSignedPlaybackUrl(validKey, {
      expiresIn: 604801,
    })
  );

  await assert.rejects(
    storage.generateSignedPlaybackUrl(validKey, {
      expiresIn: -1,
    })
  );
});
