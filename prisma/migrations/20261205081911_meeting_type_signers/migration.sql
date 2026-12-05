-- CreateEnum
CREATE TYPE "MeetingType" AS ENUM ('INTERNAL', 'EXTERNAL', 'PRIVATE');

-- AlterTable
ALTER TABLE "Meeting" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "signer1Id" TEXT,
ADD COLUMN     "signer2Id" TEXT,
ADD COLUMN     "type" "MeetingType" NOT NULL DEFAULT 'INTERNAL';

-- CreateIndex
CREATE INDEX "Meeting_createdById_idx" ON "Meeting"("createdById");

-- CreateIndex
CREATE INDEX "Meeting_signer1Id_idx" ON "Meeting"("signer1Id");

-- CreateIndex
CREATE INDEX "Meeting_signer2Id_idx" ON "Meeting"("signer2Id");

-- AddForeignKey
ALTER TABLE "Meeting" ADD CONSTRAINT "Meeting_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Meeting" ADD CONSTRAINT "Meeting_signer1Id_fkey" FOREIGN KEY ("signer1Id") REFERENCES "MeetingAttendee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Meeting" ADD CONSTRAINT "Meeting_signer2Id_fkey" FOREIGN KEY ("signer2Id") REFERENCES "MeetingAttendee"("id") ON DELETE SET NULL ON UPDATE CASCADE;
