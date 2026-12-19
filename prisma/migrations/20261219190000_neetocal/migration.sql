-- AlterTable
ALTER TABLE "Advisor" ADD COLUMN "neetoCalSlug" TEXT;

-- AlterTable
ALTER TABLE "MeetingRequest" ADD COLUMN "neetoBookingSid" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "MeetingRequest_neetoBookingSid_key" ON "MeetingRequest"("neetoBookingSid");
