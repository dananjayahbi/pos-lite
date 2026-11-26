'use client';

import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatRupee } from '@/lib/format';
import { formatChartAxisAmount } from './analytics';
import type { TopProduct } from './types';

interface TopProductsChartProps {
  data: TopProduct[];
}

interface ProductTickProps {
  x?: number | string;
  y?: number | string;
  payload?: { value?: string | number } | undefined;
}

export function TopProductsChart({ data }: TopProductsChartProps) {
  const truncated = data.map((d) => ({
    ...d,
    shortName: d.name.length > 22 ? `${d.name.slice(0, 20)}…` : d.name,
  }));

  /**
   * ARGUS #1112: a truncated bar label could not be identified. The tick keeps
   * the compact label but carries the full product name in a native SVG tooltip
   * and the axis is wider, so hovering the label reveals the product.
   */
  const renderProductTick = ({ x = 0, y = 0, payload }: ProductTickProps) => {
    const shortName = String(payload?.value ?? '');
    const fullName =
      truncated.find((item) => item.shortName === shortName)?.name ?? shortName;
    return (
      <g transform={`translate(${x},${y})`}>
        <title>{fullName}</title>
        <text x={0} y={0} dy={4} textAnchor="end" fill="#3A2D28" fontSize={11}>
          {shortName}
        </text>
      </g>
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold text-espresso">
          Top Products
        </CardTitle>
        <p className="text-xs text-sand-ink">By revenue · excl. tax · last 7 days</p>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <p className="py-8 text-center text-sm text-sand-ink">
            No product sales yet.
          </p>
        ) : (
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={truncated} layout="vertical" margin={{ left: 8 }}>
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="#D1C7BD"
                horizontal={false}
              />
              <XAxis
                type="number"
                tick={{ fontSize: 11, fill: '#CBAD8D' }}
                axisLine={false}
                tickLine={false}
                tickFormatter={formatChartAxisAmount}
              />
              <YAxis
                type="category"
                dataKey="shortName"
                width={160}
                tick={renderProductTick}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                contentStyle={{
                  borderRadius: 8,
                  border: '1px solid #D1C7BD',
                  fontSize: 12,
                }}
                formatter={(value) => [formatRupee(Number(value)), 'Revenue']}
                labelFormatter={(label) => {
                  const item = truncated.find((t) => t.shortName === label);
                  return item?.name ?? String(label);
                }}
              />
              <Bar
                dataKey="revenue"
                fill="#A48374"
                radius={[0, 4, 4, 0]}
                barSize={20}
              />
            </BarChart>
          </ResponsiveContainer>
        )}
      </CardContent>
    </Card>
  );
}
