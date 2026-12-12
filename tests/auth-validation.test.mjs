import assert from "node:assert/strict";
import { test } from "node:test";

import {
    validateUsername,
    normalizeEmail,
    validateRegistrationPassword,
    validateLoginPassword,
    isRequestObject,
} from "../src/utils/auth-validation.ts";

// USERNAME VALIDATION

test("accepts valid usernames", () => {
    for (const username of [
        "abc",
        "test_user",
        "User123",
        "a".repeat(30),
    ]) {
        assert.equal(validateUsername(username), username);
    }
});

test("trims surrounding username whitespace", () => {
    assert.equal(validateUsername("  test_user  "), "test_user");
});

test("rejects usernames outside length limits", () => {
    for (const username of ["", "ab", "a".repeat(31)]) {
        assert.equal(validateUsername(username), null);
    }
});

test("rejects unsupported username characters", () => {
    for (const username of [
        "test user",
        "test-user",
        "test@user",
        "test.user",
        "用户名称",
    ]) {
        assert.equal(validateUsername(username), null);
    }
});

test("rejects non-string usernames", () => {
    for (const value of [null, undefined, 123, true, {}, []]) {
        assert.equal(validateUsername(value), null);
    }
});

// EMAIL VALIDATION

test("accepts valid email addresses", () => {
    assert.equal(
        normalizeEmail("user@example.com"),
        "user@example.com"
    );
});

test("normalizes email case and whitespace", () => {
    assert.equal(
        normalizeEmail("  USER@EXAMPLE.COM  "),
        "user@example.com"
    );
});

test("rejects malformed email addresses", () => {
    for (const email of [
        "",
        "user",
        "user@",
        "@example.com",
        "user@example",
        "user@@example.com",
        "user name@example.com",
    ]) {
        assert.equal(normalizeEmail(email), null);
    }
});

test("enforces maximum email length", () => {
    const valid = `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(61)}`;

    assert.equal(valid.length, 254);
    assert.equal(normalizeEmail(valid), valid);
    assert.equal(normalizeEmail(valid + "a"), null);
});

test("rejects non-string email values", () => {
    for (const value of [null, undefined, 123, true, {}, []]) {
        assert.equal(normalizeEmail(value), null);
    }
});

// REGISTRATION PASSWORD VALIDATION

test("accepts registration password length boundaries", () => {
    assert.equal(
        validateRegistrationPassword("a".repeat(15)),
        true
    );

    assert.equal(
        validateRegistrationPassword("a".repeat(128)),
        true
    );
});

test("rejects registration passwords outside length limits", () => {
    for (const password of [
        "",
        "a".repeat(14),
        "a".repeat(129),
    ]) {
        assert.equal(
            validateRegistrationPassword(password),
            false
        );
    }
});

test("counts Unicode code points in registration passwords", () => {
    assert.equal(
        validateRegistrationPassword("😀".repeat(14)),
        false
    );

    assert.equal(
        validateRegistrationPassword("😀".repeat(15)),
        true
    );

    assert.equal(
        validateRegistrationPassword("😀".repeat(128)),
        true
    );

    assert.equal(
        validateRegistrationPassword("😀".repeat(129)),
        false
    );
});

test("allows spaces and special characters in passwords", () => {
    assert.equal(
        validateRegistrationPassword("My password !@#$ 123"),
        true
    );
});

test("rejects non-string registration passwords", () => {
    for (const value of [null, undefined, 123, true, {}, []]) {
        assert.equal(
            validateRegistrationPassword(value),
            false
        );
    }
});

// LOGIN PASSWORD VALIDATION

test("accepts legacy short passwords during login", () => {
    assert.equal(validateLoginPassword("a"), true);
    assert.equal(validateLoginPassword("oldpass"), true);
});

test("enforces login password length boundaries", () => {
    assert.equal(validateLoginPassword(""), false);
    assert.equal(validateLoginPassword("a".repeat(128)), true);
    assert.equal(validateLoginPassword("a".repeat(129)), false);
});

test("counts Unicode code points in login passwords", () => {
    assert.equal(
        validateLoginPassword("😀".repeat(128)),
        true
    );

    assert.equal(
        validateLoginPassword("😀".repeat(129)),
        false
    );
});

test("rejects non-string login passwords", () => {
    for (const value of [null, undefined, 123, true, {}, []]) {
        assert.equal(validateLoginPassword(value), false);
    }
});

// REQUEST BODY VALIDATION

test("accepts request objects", () => {
    assert.equal(isRequestObject({}), true);

    assert.equal(
        isRequestObject({ username: "testuser" }),
        true
    );
});

test("rejects invalid request body types", () => {
    for (const value of [
        null,
        undefined,
        [],
        "hello",
        123,
        true,
    ]) {
        assert.equal(isRequestObject(value), false);
    }
});