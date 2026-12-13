export function isUniqueConstraintViolation(
    error: unknown,
    constraint: string
): boolean {
    const visited = new Set<object>();

    let current: unknown = error;

    while (
        typeof current === "object" &&
        current !== null
    ) {
        if (visited.has(current)) {
            return false;
        }

        visited.add(current);

        const candidate = current as {
            sqlState?: unknown;
            code?: unknown;
            constraint?: unknown;
            cause?: unknown;
        };

        const isUniqueViolation =
            candidate.sqlState === "23505" ||
            candidate.code === "23505";

        if (
            isUniqueViolation &&
            candidate.constraint === constraint
        ) {
            return true;
        }

        current = candidate.cause;
    }

    return false;
}
export function isForeignKeyConstraintViolation(
    error: unknown,
    constraint: string
): boolean {
    const visited = new Set<object>();
    let current: unknown = error;

    while (typeof current === "object" && current !== null) {
        if (visited.has(current)) {
            return false;
        }

        visited.add(current);

        const candidate = current as {
            sqlState?: unknown;
            code?: unknown;
            constraint?: unknown;
            cause?: unknown;
        };

        const isForeignKeyViolation =
            candidate.sqlState === "23503" ||
            candidate.code === "23503";

        if (
            isForeignKeyViolation &&
            candidate.constraint === constraint
        ) {
            return true;
        }

        current = candidate.cause;
    }

    return false;
}