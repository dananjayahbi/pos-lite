import { Suspense } from "react";
import DamagedStockClient from "@/components/reports/DamagedStockClient";
import { ErrorBoundary } from "@/components/ErrorBoundary";

export default function DamagedStockPage() {
  return (
    <Suspense>
      <ErrorBoundary>
        <DamagedStockClient />
      </ErrorBoundary>
    </Suspense>
  );
}
