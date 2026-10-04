import { db } from "../prisma/db.js";

export async function createModerationAction(
  reportId: number,
  moderatorId: number,
  action: string
) {
  return await db.orm.public.ModerationAction.create({
    reportId,
    moderatorId,
    action,
  });
}

export async function getModerationActionById(id: number) {
  return await db.orm.public.ModerationAction
    .select(
      "id",
      "reportId",
      "moderatorId",
      "action"
    )
    .where({ id })
    .first();
}

export async function deleteModerationAction(id: number) {
  return await db.orm.public.ModerationAction
    .where({ id })
    .delete();
}