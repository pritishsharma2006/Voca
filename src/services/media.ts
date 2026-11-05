
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

async function runFFprobe(filePath: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const args = [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      filePath,
    ];

    const child = spawn("ffprobe", args);

    let output = "";
    let errorOutput = "";

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");

    child.stdout.on("data", (chunk: string) => {
      output += chunk;
    });

    child.stderr.on("data", (chunk: string) => {
      errorOutput += chunk;
    });

    child.once("error", (error) => {
      reject(new Error("Failed to start FFprobe", { cause: error }));
    });

    child.once("close", (code) => {
      if (code !== 0) {
        reject(new Error(`FFprobe failed: ${errorOutput}`));
        return;
      }

      const duration = Number.parseFloat(output.trim());

      if (!Number.isFinite(duration) || duration <= 0) {
        reject(new Error("Invalid audio duration"));
        return;
      }

      resolve(Math.round(duration));
    });
  });
}

export async function getAudioDuration(
  input: string | Readable
): Promise<number> {
  if (typeof input === "string") {
    return runFFprobe(input);
  }

  const tempDirectory = await mkdtemp(
    join(tmpdir(), "voca-audio-")
  );

  const tempFilePath = join(tempDirectory, "audio-upload");

  try {
    await pipeline(
      input,
      createWriteStream(tempFilePath)
    );

    return await runFFprobe(tempFilePath);
  } finally {
    await rm(tempDirectory, {
      recursive: true,
      force: true,
    });
  }
}
