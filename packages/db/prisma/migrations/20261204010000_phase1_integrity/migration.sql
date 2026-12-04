-- If legacy references span boards, reject the migration without changing those rows.
BEGIN;

-- DropForeignKey
ALTER TABLE "ColumnValue" DROP CONSTRAINT "ColumnValue_columnId_fkey";

-- DropForeignKey
ALTER TABLE "ColumnValue" DROP CONSTRAINT "ColumnValue_itemId_fkey";

-- DropForeignKey
ALTER TABLE "File" DROP CONSTRAINT "File_columnId_fkey";

-- DropForeignKey
ALTER TABLE "File" DROP CONSTRAINT "File_itemId_fkey";

-- DropForeignKey
ALTER TABLE "Item" DROP CONSTRAINT "Item_groupId_fkey";

-- AlterTable
ALTER TABLE "ColumnValue" ADD COLUMN     "boardId" UUID;
UPDATE "ColumnValue" v SET "boardId" = i."boardId"
FROM "Item" i WHERE v."itemId" = i.id;
ALTER TABLE "ColumnValue" ALTER COLUMN "boardId" SET NOT NULL;

-- AlterTable
ALTER TABLE "File" ADD COLUMN     "boardId" UUID;
UPDATE "File" f SET "boardId" = i."boardId"
FROM "Item" i WHERE f."itemId" = i.id;
UPDATE "File" f SET "boardId" = c."boardId"
FROM "Column" c WHERE f."itemId" IS NULL AND f."columnId" = c.id;
ALTER TABLE "File" ADD CONSTRAINT "File_attachment_board_check"
    CHECK (("boardId" IS NOT NULL) = ("itemId" IS NOT NULL OR "columnId" IS NOT NULL));

-- CreateIndex
CREATE UNIQUE INDEX "Column_id_boardId_key" ON "Column"("id", "boardId");

-- CreateIndex
CREATE INDEX "File_itemId_columnId_idx" ON "File"("itemId", "columnId");

-- CreateIndex
CREATE INDEX "File_commentId_idx" ON "File"("commentId");

-- CreateIndex
CREATE UNIQUE INDEX "Group_id_boardId_key" ON "Group"("id", "boardId");

-- CreateIndex
CREATE UNIQUE INDEX "Item_id_boardId_key" ON "Item"("id", "boardId");

-- AddForeignKey
ALTER TABLE "Item" ADD CONSTRAINT "Item_groupId_boardId_fkey" FOREIGN KEY ("groupId", "boardId") REFERENCES "Group"("id", "boardId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ColumnValue" ADD CONSTRAINT "ColumnValue_itemId_boardId_fkey" FOREIGN KEY ("itemId", "boardId") REFERENCES "Item"("id", "boardId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ColumnValue" ADD CONSTRAINT "ColumnValue_columnId_boardId_fkey" FOREIGN KEY ("columnId", "boardId") REFERENCES "Column"("id", "boardId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "File" ADD CONSTRAINT "File_itemId_boardId_fkey" FOREIGN KEY ("itemId", "boardId") REFERENCES "Item"("id", "boardId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "File" ADD CONSTRAINT "File_columnId_boardId_fkey" FOREIGN KEY ("columnId", "boardId") REFERENCES "Column"("id", "boardId") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
