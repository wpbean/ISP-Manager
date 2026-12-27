-- AlterTable
ALTER TABLE "Olt" ADD COLUMN     "counters" JSONB,
ADD COLUMN     "health" JSONB;

-- CreateTable
CREATE TABLE "OltSample" (
    "id" BIGSERIAL NOT NULL,
    "oltId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cpu" DOUBLE PRECISION,
    "memory" DOUBLE PRECISION,
    "temperature" DOUBLE PRECISION,
    "online" INTEGER NOT NULL,

    CONSTRAINT "OltSample_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OltSample_oltId_at_idx" ON "OltSample"("oltId", "at");

-- AddForeignKey
ALTER TABLE "OltSample" ADD CONSTRAINT "OltSample_oltId_fkey" FOREIGN KEY ("oltId") REFERENCES "Olt"("id") ON DELETE CASCADE ON UPDATE CASCADE;
