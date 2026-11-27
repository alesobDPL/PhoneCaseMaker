ALTER TABLE "Configuration"
    ADD COLUMN "userId" TEXT,
    ADD COLUMN "guestTokenHash" TEXT,
    ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD CONSTRAINT "Configuration_userId_fkey" FOREIGN KEY ("userId")
        REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Configuration_userId_idx" ON "Configuration"("userId");
CREATE INDEX "Configuration_guestTokenHash_createdAt_idx" ON "Configuration"("guestTokenHash", "createdAt");

ALTER TABLE "Order"
    ADD COLUMN "model" "PhoneModel",
    ADD COLUMN "color" "CaseColor",
    ADD COLUMN "material" "CaseMaterial",
    ADD COLUMN "finish" "CaseFinish",
    ADD COLUMN "imageUrl" TEXT,
    ADD COLUMN "croppedImageUrl" TEXT;

-- BACKFILL START
UPDATE "Order" AS o
SET "model" = c."model", "color" = c."color",
    "material" = c."material", "finish" = c."finish",
    "imageUrl" = c."imageUrl", "croppedImageUrl" = c."croppedImageUrl"
FROM "Configuration" AS c
WHERE o."configurationId" = c."id" AND o."imageUrl" IS NULL;

UPDATE "Configuration" AS c
SET "userId" = first_order."userId"
FROM (
    SELECT DISTINCT ON ("configurationId") "configurationId", "userId"
    FROM "Order"
    ORDER BY "configurationId", "isPaid" DESC, "createdAt", "id"
) AS first_order
WHERE c."id" = first_order."configurationId" AND c."userId" IS NULL;
-- BACKFILL END
