-- AlterTable
ALTER TABLE "Configuration" ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "UploadedFile" (
    "key" TEXT NOT NULL,
    "ownerTokenHash" TEXT,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleteAfter" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "UploadedFile_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "OrphanFile" (
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "keep" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "OrphanFile_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "RetentionRun" (
    "id" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "orphanMode" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),
    "ordersEligible" INTEGER NOT NULL DEFAULT 0,
    "ordersDeleted" INTEGER NOT NULL DEFAULT 0,
    "ordersBlocked" INTEGER NOT NULL DEFAULT 0,
    "configurationsEligible" INTEGER NOT NULL DEFAULT 0,
    "configurationsDeleted" INTEGER NOT NULL DEFAULT 0,
    "filesDue" INTEGER NOT NULL DEFAULT 0,
    "filesDeleted" INTEGER NOT NULL DEFAULT 0,
    "filesFailed" INTEGER NOT NULL DEFAULT 0,
    "filesStillReferenced" INTEGER NOT NULL DEFAULT 0,
    "orphansFound" INTEGER NOT NULL DEFAULT 0,
    "orphansQueued" INTEGER NOT NULL DEFAULT 0,
    "errorCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "RetentionRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "UploadedFile_ownerTokenHash_createdAt_idx" ON "UploadedFile"("ownerTokenHash", "createdAt");

-- CreateIndex
CREATE INDEX "UploadedFile_userId_createdAt_idx" ON "UploadedFile"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "UploadedFile_createdAt_idx" ON "UploadedFile"("createdAt");

-- CreateIndex
CREATE INDEX "UploadedFile_deleteAfter_idx" ON "UploadedFile"("deleteAfter");

-- CreateIndex
CREATE INDEX "Configuration_createdAt_idx" ON "Configuration"("createdAt");

-- CreateIndex
CREATE INDEX "Configuration_updatedAt_idx" ON "Configuration"("updatedAt");

-- CreateIndex
CREATE INDEX "Order_userId_isPaid_createdAt_idx" ON "Order"("userId", "isPaid", "createdAt");

-- CreateIndex
CREATE INDEX "Order_configurationId_idx" ON "Order"("configurationId");

-- CreateIndex
CREATE INDEX "Order_isPaid_updated_idx" ON "Order"("isPaid", "updated");

-- BACKFILL START
UPDATE "Configuration" SET "updatedAt" = "createdAt";
-- BACKFILL END
