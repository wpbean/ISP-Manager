-- CreateTable
CREATE TABLE "Olt" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "vendor" TEXT NOT NULL DEFAULT 'AUTO',
    "host" TEXT NOT NULL,
    "snmpPort" INTEGER NOT NULL DEFAULT 161,
    "snmpVersion" TEXT NOT NULL DEFAULT '2c',
    "community" TEXT NOT NULL,
    "syncIntervalMin" INTEGER NOT NULL DEFAULT 15,
    "updateCustomers" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "detected" TEXT,
    "sysName" TEXT,
    "sysDescr" TEXT,
    "sysObjectId" TEXT,
    "uptime" INTEGER,
    "lastAttemptAt" TIMESTAMP(3),
    "lastSyncAt" TIMESTAMP(3),
    "lastError" TEXT,
    "lastWarning" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Olt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OltOnu" (
    "id" TEXT NOT NULL,
    "oltId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "ponNo" INTEGER,
    "onuNo" INTEGER,
    "position" TEXT NOT NULL,
    "serial" TEXT,
    "mac" TEXT,
    "name" TEXT,
    "vendor" TEXT,
    "model" TEXT,
    "hwVersion" TEXT,
    "swVersion" TEXT,
    "status" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "downReason" TEXT,
    "rxPower" DOUBLE PRECISION,
    "txPower" DOUBLE PRECISION,
    "oltRxPower" DOUBLE PRECISION,
    "temperature" DOUBLE PRECISION,
    "voltage" DOUBLE PRECISION,
    "distance" INTEGER,
    "lastUp" TEXT,
    "lastDown" TEXT,
    "present" BOOLEAN NOT NULL DEFAULT true,
    "customerId" TEXT,
    "linkLocked" BOOLEAN NOT NULL DEFAULT false,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OltOnu_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Olt_name_key" ON "Olt"("name");

-- CreateIndex
CREATE UNIQUE INDEX "OltOnu_customerId_key" ON "OltOnu"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "OltOnu_oltId_key_key" ON "OltOnu"("oltId", "key");

-- AddForeignKey
ALTER TABLE "OltOnu" ADD CONSTRAINT "OltOnu_oltId_fkey" FOREIGN KEY ("oltId") REFERENCES "Olt"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OltOnu" ADD CONSTRAINT "OltOnu_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
