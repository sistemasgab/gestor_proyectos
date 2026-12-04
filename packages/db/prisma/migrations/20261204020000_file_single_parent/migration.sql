-- A file belongs to exactly one parent: an item (optionally in a files column) or a comment.
-- Comment attachments reach their board through the comment, so they never carry a board and
-- cannot disagree with an item's board.
-- Prisma does not wrap migrations in a transaction; keep both constraint swaps atomic.
BEGIN;

ALTER TABLE "File" DROP CONSTRAINT "File_attachment_parent_check";
ALTER TABLE "File" ADD CONSTRAINT "File_attachment_parent_check"
    CHECK (num_nonnulls("itemId", "commentId") = 1);

-- boardId is present exactly for item attachments; a column attachment always has an item.
ALTER TABLE "File" DROP CONSTRAINT "File_attachment_board_check";
ALTER TABLE "File" ADD CONSTRAINT "File_attachment_board_check"
    CHECK (
        ("boardId" IS NOT NULL) = ("itemId" IS NOT NULL)
        AND ("columnId" IS NULL OR "itemId" IS NOT NULL)
    );

COMMIT;
