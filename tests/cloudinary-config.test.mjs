import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

function runIsolated(source, overrides = {}) {
    const env = { ...process.env };

    delete env.CLOUDINARY_CLOUD_NAME;
    delete env.CLOUDINARY_API_KEY;
    delete env.CLOUDINARY_API_SECRET;
    delete env.CLOUDINARY_URL;

    return spawnSync(
        process.execPath,
        [
            "--import",
            "tsx",
            "--input-type=module",
            "-e",
            source
        ],
        {
            env: {
                ...env,
                DOTENV_CONFIG_PATH: ".env.nonexistent-for-test",
                DOTENV_CONFIG_QUIET: "true",
                ...overrides
            },
            encoding: "utf8",
            timeout: 15000
        }
    );
}

function assertSuccessful(result) {
    assert.ifError(result.error);

    assert.equal(
        result.status,
        0,
        result.stderr || result.stdout
    );
}

test("Cloudinary module imports without credentials", () => {
    const result = runIsolated(`
        import { getCloudinary }
            from "./src/config/cloudinary.ts";

        if (typeof getCloudinary !== "function") {
            throw new Error("Missing Cloudinary getter");
        }
    `);

    assertSuccessful(result);
});

test("Cloudinary operation rejects missing credentials", () => {
    const result = runIsolated(`
        import assert from "node:assert/strict";
        import { getCloudinary }
            from "./src/config/cloudinary.ts";

        assert.throws(
            () => getCloudinary(),
            /Missing Cloudinary configuration/
        );
    `);

    assertSuccessful(result);
});

test("Cloudinary operation rejects partial credentials", () => {
    const result = runIsolated(`
        import assert from "node:assert/strict";
        import { getCloudinary }
            from "./src/config/cloudinary.ts";

        assert.throws(
            () => getCloudinary(),
            /Missing Cloudinary configuration/
        );
    `, {
        CLOUDINARY_CLOUD_NAME: "test-cloud"
    });

    assertSuccessful(result);
});

test("Cloudinary initializes lazily with valid configuration fields", () => {
    const result = runIsolated(`
        import assert from "node:assert/strict";
        import { getCloudinary }
            from "./src/config/cloudinary.ts";

        const first = getCloudinary();
        const second = getCloudinary();

        assert.equal(first, second);

        const config = first.config();

        assert.equal(config.cloud_name, "test-cloud");
        assert.equal(config.api_key, "test-key");
        assert.equal(config.api_secret, "test-secret");
        assert.equal(config.secure, true);
    `, {
        CLOUDINARY_CLOUD_NAME: "test-cloud",
        CLOUDINARY_API_KEY: "test-key",
        CLOUDINARY_API_SECRET: "test-secret"
    });

    assertSuccessful(result);
});

test("Failed initialization does not prevent later initialization", () => {
    const result = runIsolated(`
        import assert from "node:assert/strict";
        import { getCloudinary }
            from "./src/config/cloudinary.ts";

        assert.throws(
            () => getCloudinary(),
            /Missing Cloudinary configuration/
        );

        process.env.CLOUDINARY_CLOUD_NAME = "test-cloud";
        process.env.CLOUDINARY_API_KEY = "test-key";
        process.env.CLOUDINARY_API_SECRET = "test-secret";

        assert.equal(
            getCloudinary().config().cloud_name,
            "test-cloud"
        );
    `);

    assertSuccessful(result);
});