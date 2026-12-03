'use client';

import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDashboardDay } from '@/lib/dashboard/dateFormat';
import { formatRupee } from '@/lib/format';
import { formatChartAxisAmount } from './analytics';
import type { DailyRevenue } from './types';

interface RevenueTrendChartProps {
  data: DailyRevenue[];
}

export function RevenueTrendChart({ data }: RevenueTrendChartProps) {
  const formatted = data.map((d) => ({
    ...d,
    label: formatDashboardDay(d.date),
  }));

  // ARGUS #1113: the 7-day range is always fully bucketed, so a zero-data
  // tenant still produced a chart (a flat degenerate area). Show the empty
  // state whenever no day carries any sales, refund or revenue activity.
  const hasActivity = data.some(
    (d) => d.salesCount > 0 || d.revenue !== 0 || (d.refunds ?? 0) !== 0,
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold text-espresso">
          Revenue Trend
        </CardTitle>
        <p className="text-xs text-sand-ink">Last 7 days · excl. tax, net of refunds</p>
      </CardHeader>
      <CardContent>
        {!hasActivity ? (
          <div className="flex h-[260px] flex-col items-center justify-center rounded-lg border border-dashed border-mist bg-linen/20 px-4 text-center">
            <p className="text-sm font-medium text-espresso">No revenue in the last 7 days</p>
            <p className="mt-1 text-xs text-sand-ink">
              Completed sales will appear here as a daily trend.
            </p>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={formatted}>
              <defs>
                <linearGradient id="revenueGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#A48374" stopOpacity={0.3} />
                  <stop offset="100%" stopColor="#A48374" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#D1C7BD" />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: '#CBAD8D' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 11, fill: '#CBAD8D' }}
                axisLine={false}
                tickLine={false}
                width={80}
                tickFormatter={formatChartAxisAmount}
              />
              <Tooltip
                contentStyle={{
                  borderRadius: 8,
                  border: '1px solid #D1C7BD',
                  fontSize: 12,
                }}
                formatter={(value) => [formatRupee(Number(value)), 'Revenue']}
              />
              <Area
                type="monotone"
                dataKey="revenue"
                stroke="#A48374"
                strokeWidth={2}
                fill="url(#revenueGradient)"
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </CardContent>
    </Card>
  );
}
