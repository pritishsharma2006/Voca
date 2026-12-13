
import { db } from "../prisma/db.js";
import { getAudioById } from "./audio.js";

export async function createPost(
    userId: number,
    audioId: number,
    status: string,
    visibility: string,
    isAnonymous: boolean = false
) {
    const audio = await getAudioById(audioId);

    if (!audio) {
        throw new Error("AUDIO_NOT_FOUND");
    }

    if (audio.userId !== userId) {
        throw new Error("AUDIO_FORBIDDEN");
    }
    const existingPost = await db.orm.public.Post
        .select("id")
        .where({ audioId })
        .first();

    if (existingPost) {
        throw new Error("AUDIO_ALREADY_USED");
    }

    return await db.orm.public.Post.create({
        userId,
        audioId,
        status,
        visibility,
        isAnonymous
    });
}

export async function getPostById(id: number) {
    return await db.orm.public.Post
        .select(
            "id",
            "userId",
            "audioId",
            "status",
            "visibility",
            "isAnonymous"
        )
        .where({
            id,
            status: "published",
            visibility: "public"
        })
        .first();
}

export async function getPostByIdForOwnershipCheck(id: number) {
    return await db.orm.public.Post
        .select("id", "userId")
        .where({ id })
        .first();
}

export async function getPosts(
    limit: number,
    offset: number,
    guestOnly: boolean = false
) {
    const rows = await db.orm.public.Post
        .select(
            "id",
            "userId",
            "audioId",
            "status",
            "visibility",
            "isAnonymous"
        )
        .where({
            status: "published",
            visibility: "public",
            ...(guestOnly ? { isAnonymous: true } : {})
        })
        .limit(limit + 1)
        .offset(offset)
        .orderBy((p) => p.createdAt.desc())
        .all();

    const hasMore = rows.length > limit;

    return {
        posts: rows.slice(0, limit),
        hasMore
    };
}

export async function updatePost(
    id: number,
    userId: number,
    status: string
) {
    await db.orm.public.Post
        .where({ id, userId })
        .update({ status });

    return await db.orm.public.Post
        .select(
            "id",
            "userId",
            "audioId",
            "status",
            "visibility",
            "isAnonymous"
        )
        .where({ id, userId })
        .first();
}

export async function deletePost(
    id: number,
    userId: number
) {
    return await db.transaction(async (tx) => {
        const post = await tx.orm.public.Post
            .select("id")
            .where({ id, userId })
            .first();

        if (!post) {
            return false;
        }

        const reports = await tx.orm.public.Report
            .select("id")
            .where({ postId: id })
            .all();

        const reportIds = reports.map((report) => report.id);

        if (reportIds.length > 0) {
            await tx.orm.public.ModerationAction
                .where((action) => action.reportId.in(reportIds))
                .delete();
        }

        await tx.orm.public.Comment.where({ postId: id }).delete();
        await tx.orm.public.Bookmark.where({ postId: id }).delete();
        await tx.orm.public.Reshare.where({ postId: id }).delete();
        await tx.orm.public.PostCategory.where({ postId: id }).delete();
        await tx.orm.public.PostTag.where({ postId: id }).delete();
        await tx.orm.public.Report.where({ postId: id }).delete();
        await tx.orm.public.Post.where({ id, userId }).delete();

        return true;
    });
}

export async function getPostIdentity(id: number) {
    return await db.orm.public.Post
        .select("id", "userId")
        .where({ id })
        .first();
}


export async function getPublicPostAuthor(userId: number) {
    return await db.orm.public.User
        .select("id", "username")
        .where({ id: userId })
        .first();
}

export async function getPostsByCategory(
  categoryId: number,
  limit: number,
  offset: number,
  guestOnly = false
) {
  const rows = await db.orm.public.Post
    .select(
      "id",
      "userId",
      "audioId",
      "status",
      "visibility",
      "isAnonymous"
    )
    .where({
      status: "published",
      visibility: "public",
      ...(guestOnly ? { isAnonymous: true } : {}),
    })
    .where((p) =>
      p.categories.some((pc) => pc.categoryId.eq(categoryId))
    )
    .limit(limit + 1)
    .offset(offset)
    .orderBy((p) => p.createdAt.desc())
    .all();

  const hasMore = rows.length > limit;

  return {
    posts: rows.slice(0, limit),
    hasMore,
  };
}

export async function getPublicPostAuthors(userIds: number[]) {
    const uniqueUserIds = [...new Set(userIds)];

    if (uniqueUserIds.length === 0) {
        return [];
    }

    return await db.orm.public.User
        .select("id", "username")
        .where((user) => user.id.in(uniqueUserIds))
        .all();
}

export async function getPostsByTag(
  tagId: number,
  limit: number,
  offset: number,
  guestOnly = false
) {
  const rows = await db.orm.public.Post
    .select(
      "id",
      "userId",
      "audioId",
      "status",
      "visibility",
      "isAnonymous"
    )
    .where({
      status: "published",
      visibility: "public",
      ...(guestOnly ? { isAnonymous: true } : {}),
    })
    .where((p) =>
      p.tags.some((pt) => pt.tagId.eq(tagId))
    )
    .limit(limit + 1)
    .offset(offset)
    .orderBy((p) => p.createdAt.desc())
    .all();

  const hasMore = rows.length > limit;

  return {
    posts: rows.slice(0, limit),
    hasMore,
  };
}