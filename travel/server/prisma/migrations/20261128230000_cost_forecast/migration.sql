ALTER TABLE "TripItem" ADD COLUMN "includes" JSONB;
ALTER TABLE "BudgetLine" ADD COLUMN "forecastKey" TEXT;
ALTER TABLE "Trip" ADD COLUMN "forecastRates" JSONB, ADD COLUMN "forecastAt" TIMESTAMP(3);
CREATE TABLE "CostForecast" (
  "id" TEXT NOT NULL,
  "tripId" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "category" TEXT NOT NULL DEFAULT 'OTHER',
  "label" TEXT NOT NULL,
  "amount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "reason" TEXT,
  "status" TEXT NOT NULL DEFAULT 'SUGGESTED',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CostForecast_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CostForecast_tripId_key_key" ON "CostForecast"("tripId", "key");
ALTER TABLE "CostForecast" ADD CONSTRAINT "CostForecast_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
