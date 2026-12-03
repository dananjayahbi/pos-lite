export interface DailyRevenue {
  date: string;
  /** Net revenue for the day: excl. tax and net of refunds. */
  revenue: number;
  salesCount: number;
  /** Refunds accounted to this day (already deducted from `revenue`). */
  refunds?: number;
}

export interface PaymentBreakdown {
  method: string;
  count: number;
  total: number;
}

export interface TopProduct {
  name: string;
  quantity: number;
  revenue: number;
}

export interface ChartAnalytics {
  dailyRevenue: DailyRevenue[];
  paymentBreakdown: PaymentBreakdown[];
  topProducts: TopProduct[];
}
