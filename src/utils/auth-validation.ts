const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,30}$/;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateUsername(
    value: unknown
): string | null {

    if (typeof value !== "string") {
        return null;
    }

    const username = value.trim();

    if (!USERNAME_PATTERN.test(username)) {
        return null;
    }

    return username;
}

export function normalizeEmail(
    value: unknown
): string | null {

    if (typeof value !== "string") {
        return null;
    }

    const email = value.trim().toLowerCase();

    if (
        email.length > 254 ||
        !EMAIL_PATTERN.test(email)
    ) {
        return null;
    }

    return email;
}

export function validateRegistrationPassword(
    value: unknown
): value is string {

    return (
        typeof value === "string" &&
        Array.from(value).length >= 15 &&
        Array.from(value).length <= 128
    );
}

export function validateLoginPassword(
    value: unknown
): value is string {

    return (
        typeof value === "string" &&
        value.length > 0 &&
        Array.from(value).length <= 128
    );
}

export function isRequestObject(
    value: unknown
): value is Record<string, unknown> {

    return (
        typeof value === "object" &&
        value !== null &&
        !Array.isArray(value)
    );
}