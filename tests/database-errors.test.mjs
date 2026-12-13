import assert from "node:assert/strict";
import { test } from "node:test";

import {
    isUniqueConstraintViolation,
    isForeignKeyConstraintViolation,
} from "../src/utils/database-errors.ts";

test("recognizes Prisma Next unique constraint errors", () => {
  assert.equal(
    isUniqueConstraintViolation(
      {
        sqlState: "23505",
        constraint: "user_email_key",
      },
      "user_email_key"
    ),
    true
  );
});

test("recognizes raw PostgreSQL unique constraint errors", () => {
  assert.equal(
    isUniqueConstraintViolation(
      {
        code: "23505",
        constraint: "user_username_key",
      },
      "user_username_key"
    ),
    true
  );
});

test("recognizes nested database errors", () => {
  const error = new Error("Query failed", {
    cause: {
      code: "23505",
      constraint: "user_email_key",
    },
  });

  assert.equal(
    isUniqueConstraintViolation(error, "user_email_key"),
    true
  );
});

test("rejects unrelated unique constraints", () => {
  assert.equal(
    isUniqueConstraintViolation(
      {
        sqlState: "23505",
        constraint: "user_pkey",
      },
      "user_email_key"
    ),
    false
  );
});

test("rejects non-unique database errors", () => {
  assert.equal(
    isUniqueConstraintViolation(
      {
        sqlState: "23503",
        constraint: "user_email_key",
      },
      "user_email_key"
    ),
    false
  );
});

test("handles circular error causes", () => {
  const error = new Error("Circular error");

  error.cause = error;

  assert.equal(
    isUniqueConstraintViolation(error, "user_email_key"),
    false
  );
});

test("handles invalid error values", () => {
  for (const error of [
    null,
    undefined,
    "error",
    123,
    {},
  ]) {
    assert.equal(
      isUniqueConstraintViolation(error, "user_email_key"),
      false
    );
  }
});

const foreignKey = "moderationAction_reportId_fkey";

test("recognizes Prisma Next foreign key violations", () => {
    assert.equal(
        isForeignKeyConstraintViolation({
            sqlState: "23503",
            constraint: foreignKey,
        }, foreignKey),
        true
    );
});

test("recognizes raw PostgreSQL foreign key violations", () => {
    assert.equal(
        isForeignKeyConstraintViolation({
            code: "23503",
            constraint: foreignKey,
        }, foreignKey),
        true
    );
});

test("recognizes nested foreign key violations", () => {
    const error = new Error("Query failed", {
        cause: {
            code: "23503",
            constraint: foreignKey,
        },
    });

    assert.equal(
        isForeignKeyConstraintViolation(error, foreignKey),
        true
    );
});

test("rejects unrelated foreign key violations", () => {
    assert.equal(
        isForeignKeyConstraintViolation({
            code: "23503",
            constraint: "moderationAction_moderatorId_fkey",
        }, foreignKey),
        false
    );
});

test("rejects non-foreign-key database errors", () => {
    assert.equal(
        isForeignKeyConstraintViolation({
            code: "23505",
            constraint: foreignKey,
        }, foreignKey),
        false
    );
});

test("handles circular foreign key error causes", () => {
    const error = new Error("Circular error");
    error.cause = error;

    assert.equal(
        isForeignKeyConstraintViolation(error, foreignKey),
        false
    );
});

test("handles invalid foreign key error values", () => {
    for (const error of [
        null,
        undefined,
        "error",
        123,
        {},
    ]) {
        assert.equal(
            isForeignKeyConstraintViolation(error, foreignKey),
            false
        );
    }
});