import React, { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  ActivityIndicator,
  Dimensions,
  TouchableOpacity,
  RefreshControl,
  Share,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { LineChart, PieChart } from 'react-native-chart-kit';
import { MaterialCommunityIcons, Ionicons } from '@expo/vector-icons';
import apiClient from '../api/client';

const W = Dimensions.get('window').width;

type PeriodKey = '7d' | '30d' | '6m' | '1y';

const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: '7d', label: '7D' },
  { key: '30d', label: '30D' },
  { key: '6m', label: '6M' },
  { key: '1y', label: '1Y' },
];

const formatRupees = (val: unknown) =>
  `₹${Number(val || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const KpiCard = ({ label, value, sub, icon, color, bg }: any) => (
  <View style={[styles.kpiCard, { backgroundColor: bg }]}>
    <View style={[styles.kpiIconWrap, { backgroundColor: `${color}22` }]}>
      <MaterialCommunityIcons name={icon} size={18} color={color} />
    </View>
    <Text style={styles.kpiValue} numberOfLines={1}>
      {value}
    </Text>
    <Text style={styles.kpiLabel}>{label}</Text>
    {sub ? <Text style={styles.kpiSub}>{sub}</Text> : null}
  </View>
);

export default function AnalyticsScreen({ navigation }: any) {
  const [period, setPeriod] = useState<PeriodKey>('6m');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [data, setData] = useState<any>(null);

  const fetchData = useCallback(
    async (targetPeriod: PeriodKey, silent = false) => {
      if (!silent) setLoading(true);
      setErrorMsg(null);
      try {
        const res = await apiClient.get('/analytics', { params: { period: targetPeriod } });
        setData(res.data);
      } catch (e: any) {
        const msg =
          e?.response?.data?.error || e?.message || 'Could not load business analytics.';
        setErrorMsg(msg);
        console.error('Analytics fetch failed:', msg);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    []
  );

  useEffect(() => {
    fetchData(period, false);
  }, [period, fetchData]);

  useEffect(() => {
    const unsubscribe = navigation.addListener('focus', () => {
      fetchData(period, true);
    });
    return unsubscribe;
  }, [navigation, period, fetchData]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchData(period, true);
  };

  const handleShareSummary = async () => {
    if (!data?.summary) return;
    const s = data.summary;
    try {
      await Share.share({
        message:
          `DukaanSetu Business Snapshot (${data.periodLabel || period.toUpperCase()})\n` +
          `• Revenue: ${formatRupees(s.totalRevenue)} (Offline: ${formatRupees(s.offlineRevenue)} | B2B: ${formatRupees(s.b2bRevenue)})\n` +
          `• Expenses / Procurement: ${formatRupees(s.totalExpenses)}\n` +
          `• ${s.hasUntrackedB2BCost ? 'Trading Net' : 'Net Profit'}: ${formatRupees(s.netProfitOrLoss)} (${s.profitMargin}%)\n` +
          `• To Receive: ${formatRupees(s.toReceive)} (Overdue: ${formatRupees(s.overdueReceive)})\n` +
          `• To Pay: ${formatRupees(s.toPay)} (Overdue: ${formatRupees(s.overduePay)})\n` +
          `• Stock Value: ${formatRupees(s.inventoryStockValue)}`,
      });
    } catch {
      // User dismissed share sheet
    }
  };

  if (loading && !data) {
    return (
      <View style={styles.loader}>
        <ActivityIndicator size="large" color="#059669" />
        <Text style={styles.loaderText}>Compiling Mandi Ledgers…</Text>
      </View>
    );
  }

  if (!data?.summary || !data?.charts) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={styles.errorFullWrap}>
          <Ionicons name="cloud-offline-outline" size={48} color="#94a3b8" />
          <Text style={styles.errorFullTitle}>Analytics Unavailable</Text>
          <Text style={styles.errorFullText}>
            {errorMsg || 'Failed to load analytics data from the server.'}
          </Text>
          <TouchableOpacity style={styles.retryBtn} onPress={() => fetchData(period, false)}>
            <Text style={styles.retryBtnText}>Retry</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const { summary, charts, insights = [], periodLabel = 'Selected Period' } = data;
  const isPositive = Number(summary.netProfitOrLoss) >= 0;

  const lineLabels: string[] = charts.lineChart?.labels ?? [];
  const lineRev: number[] = (charts.lineChart?.revenue ?? []).map((n: any) =>
    Number.isFinite(Number(n)) ? Number(n) : 0
  );
  const lineProfit: number[] = (charts.lineChart?.profit ?? []).map((n: any) =>
    Number.isFinite(Number(n)) ? Number(n) : 0
  );
  const hasLineData =
    lineLabels.length > 0 &&
    lineRev.length === lineLabels.length &&
    (lineRev.some((v) => v > 0) || lineProfit.some((v) => v !== 0));

  const pieData: any[] = (charts.pieChart ?? []).filter(
    (item: any) => Number(item.volume) > 0
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.iconBtn} onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={20} color="#1e293b" />
        </TouchableOpacity>
        <View style={styles.headerMid}>
          <MaterialCommunityIcons name="chart-line" size={16} color="#059669" />
          <Text style={styles.headerTitle}>Business Analytics</Text>
        </View>
        <TouchableOpacity style={styles.iconBtn} onPress={handleShareSummary}>
          <MaterialCommunityIcons name="share-variant-outline" size={18} color="#475569" />
        </TouchableOpacity>
      </View>

      {errorMsg && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorBannerText}>{errorMsg}</Text>
          <TouchableOpacity onPress={() => fetchData(period, false)}>
            <Text style={styles.errorBannerRetry}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        {/* Hero Card */}
        <LinearGradient
          colors={
            isPositive
              ? ['#052e16', '#065f46', '#0a7a57']
              : ['#450a0a', '#7f1d1d', '#991b1b']
          }
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.heroCard}
        >
          <View style={styles.heroBlob} />
          <View style={styles.heroTopRow}>
            <Text style={styles.heroLabel}>
              {summary.hasUntrackedB2BCost ? 'TRADING NET (REV − SPEND)' : 'GROSS PROFIT / LOSS'}
            </Text>
            <Text style={styles.heroPeriodTag}>{periodLabel}</Text>
          </View>

          <Text style={styles.heroValue}>
            {isPositive ? '+' : '-'}
            {formatRupees(Math.abs(Number(summary.netProfitOrLoss || 0)))}
          </Text>

          <View style={styles.heroRow}>
            <View style={styles.heroPill}>
              <MaterialCommunityIcons
                name={isPositive ? 'trending-up' : 'trending-down'}
                size={13}
                color={isPositive ? '#34d399' : '#fca5a5'}
              />
              <Text
                style={[
                  styles.heroPillText,
                  { color: isPositive ? '#34d399' : '#fca5a5' },
                ]}
              >
                {summary.profitMargin}% margin
              </Text>
            </View>
            {summary.hasUntrackedB2BCost && (
              <Text style={styles.heroCaveat}>B2B lot cost not tracked</Text>
            )}
          </View>

          <View style={styles.heroStats}>
            <View style={styles.heroStat}>
              <Text style={styles.heroStatVal} numberOfLines={1}>
                {formatRupees(summary.totalRevenue)}
              </Text>
              <Text style={styles.heroStatLbl}>Revenue</Text>
            </View>
            <View style={styles.heroStatSep} />
            <View style={styles.heroStat}>
              <Text style={styles.heroStatVal} numberOfLines={1}>
                {formatRupees(summary.totalExpenses)}
              </Text>
              <Text style={styles.heroStatLbl}>Spend / COGS</Text>
            </View>
            <View style={styles.heroStatSep} />
            <View style={styles.heroStat}>
              <Text style={styles.heroStatVal}>{summary.totalOrders ?? 0}</Text>
              <Text style={styles.heroStatLbl}>Orders</Text>
            </View>
          </View>
        </LinearGradient>

        {/* Live Working Capital & Khata Card */}
        <View style={styles.wcCard}>
          <View style={styles.wcHeader}>
            <Text style={styles.wcTitle}>Working Capital &amp; Pending Bills</Text>
            {/* Verify screen name matches your Navigator registration */}
            <TouchableOpacity
              style={styles.ledgerLinkBtn}
              onPress={() => navigation.navigate('LedgerPreview')}
            >
              <Text style={styles.ledgerLinkText}>Full Ledger →</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.wcRow}>
            <View style={[styles.wcBox, styles.wcBoxGreen]}>
              <Text style={styles.wcBoxLabel}>To Receive</Text>
              <Text style={[styles.wcBoxValue, { color: '#15803d' }]} numberOfLines={1}>
                {formatRupees(summary.toReceive)}
              </Text>
              {summary.overdueReceive > 0 && (
                <Text style={styles.wcOverdue}>
                  {formatRupees(summary.overdueReceive)} overdue
                </Text>
              )}
            </View>

            <View style={[styles.wcBox, styles.wcBoxRed]}>
              <Text style={styles.wcBoxLabel}>To Pay</Text>
              <Text style={[styles.wcBoxValue, { color: '#dc2626' }]} numberOfLines={1}>
                {formatRupees(summary.toPay)}
              </Text>
              {summary.overduePay > 0 && (
                <Text style={styles.wcOverdue}>
                  {formatRupees(summary.overduePay)} overdue
                </Text>
              )}
            </View>
          </View>

          <View style={styles.wcMiniRow}>
            <Text style={styles.wcMiniText}>
              Stock Asset: <Text style={styles.wcMiniBold}>{formatRupees(summary.inventoryStockValue)}</Text>
            </Text>
            <Text style={styles.wcMiniText}>
              Pending Dispatches: <Text style={styles.wcMiniBold}>{summary.pendingDispatches ?? 0}</Text>
            </Text>
            <Text style={[styles.wcMiniText, summary.creditHolds > 0 && { color: '#dc2626' }]}>
              Holds: <Text style={styles.wcMiniBold}>{summary.creditHolds ?? 0}</Text>
            </Text>
          </View>
        </View>

        {/* Channel Split Strip */}
        <View style={styles.channelRow}>
          <View style={styles.channelCard}>
            <Text style={styles.channelLabel}>Offline Retail Sales</Text>
            <Text style={styles.channelVal}>{formatRupees(summary.offlineRevenue)}</Text>
            <Text style={styles.channelSub}>
              Gross Profit: {formatRupees(summary.offlineGrossProfit)}
            </Text>
          </View>
          <View style={styles.channelCard}>
            <Text style={styles.channelLabel}>B2B Wholesale</Text>
            <Text style={styles.channelVal}>{formatRupees(summary.b2bRevenue)}</Text>
            <Text style={styles.channelSub}>
              Procured: {formatRupees(summary.b2bProcurement)}
            </Text>
          </View>
        </View>

        {/* KPI Grid */}
        <View style={styles.kpiGrid}>
          <KpiCard
            label="Avg Deal Size"
            value={formatRupees(summary.avgDealSize)}
            icon="handshake-outline"
            color="#2563eb"
            bg="#eff6ff"
          />
          <KpiCard
            label="Active Mandi Lots"
            value={String(summary.activeListings ?? 0)}
            sub={summary.lowStockCount > 0 ? `${summary.lowStockCount} low warehouse` : undefined}
            icon="tag-multiple-outline"
            color="#7c3aed"
            bg="#f5f3ff"
          />
          <KpiCard
            label="New B2B Buyers"
            value={String(summary.newBuyers ?? 0)}
            icon="account-plus-outline"
            color="#d97706"
            bg="#fffbeb"
          />
          <KpiCard
            label="Repeat Buyers"
            value={`${summary.repeatBuyerPct ?? 0}%`}
            sub={`${summary.repeatBuyers ?? 0} returning`}
            icon="account-sync-outline"
            color="#059669"
            bg="#ecfdf5"
          />
        </View>

        {/* Period Toggle + Trend Chart */}
        <View style={styles.periodRow}>
          <Text style={styles.sectionTitle}>Revenue Trend</Text>
          <View style={styles.periodToggle}>
            {PERIODS.map((p) => (
              <TouchableOpacity
                key={p.key}
                style={[styles.periodBtn, period === p.key && styles.periodBtnActive]}
                onPress={() => setPeriod(p.key)}
              >
                <Text style={[styles.periodText, period === p.key && styles.periodTextActive]}>
                  {p.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        <View style={styles.chartCard}>
          {hasLineData ? (
            <LineChart
              data={{
                labels: lineLabels,
                datasets: [
                  { data: lineRev, color: (o = 1) => `rgba(5,150,105,${o})`, strokeWidth: 3 },
                  { data: lineProfit, color: (o = 1) => `rgba(217,119,6,${o})`, strokeWidth: 2 },
                ],
                legend: ['Total Revenue', 'Offline Profit'],
              }}
              width={W - 64}
              height={200}
              chartConfig={{
                backgroundColor: '#fff',
                backgroundGradientFrom: '#fff',
                backgroundGradientTo: '#fff',
                decimalPlaces: 0,
                color: (o = 1) => `rgba(15,23,42,${o})`,
                labelColor: (o = 1) => `rgba(100,116,139,${o})`,
                propsForDots: { r: '3.5', strokeWidth: '1.5', stroke: '#059669' },
                propsForBackgroundLines: { stroke: '#f1f5f9', strokeDasharray: '' },
              }}
              bezier
              style={{ borderRadius: 12 }}
              withInnerLines
              withOuterLines={false}
            />
          ) : (
            <View style={styles.emptyChart}>
              <MaterialCommunityIcons name="chart-line-variant" size={32} color="#cbd5e1" />
              <Text style={styles.emptyChartText}>
                No revenue recorded in {periodLabel.toLowerCase()}.
              </Text>
            </View>
          )}
        </View>

        {/* Commodity Pie Chart */}
        <View style={styles.chartCard}>
          <Text style={styles.chartTitle}>Commodity Volume Split</Text>
          {pieData.length > 0 ? (
            <PieChart
              data={pieData}
              width={W - 64}
              height={180}
              chartConfig={{ color: (o = 1) => `rgba(0,0,0,${o})` }}
              accessor="volume"
              backgroundColor="transparent"
              paddingLeft="8"
              absolute
            />
          ) : (
            <View style={styles.emptyChart}>
              <MaterialCommunityIcons name="chart-pie" size={32} color="#cbd5e1" />
              <Text style={styles.emptyChartText}>No commodity sales yet for this period.</Text>
            </View>
          )}
        </View>

        {/* Top Commodities by Revenue */}
        {charts.topCommodities?.length > 0 && (
          <View style={styles.chartCard}>
            <Text style={styles.chartTitle}>Top Commodities by Revenue</Text>
            {charts.topCommodities.map((item: any, i: number) => (
              <View key={item.name} style={styles.commRow}>
                <View style={styles.commRank}>
                  <Text style={styles.commRankText}>#{i + 1}</Text>
                </View>
                <Text style={styles.commName} numberOfLines={1}>
                  {item.name}
                </Text>
                <View style={{ flex: 1, marginHorizontal: 10 }}>
                  <View style={styles.commBarBg}>
                    <View
                      style={[
                        styles.commBarFill,
                        { width: `${Math.min(100, Math.max(0, Number(item.pct) || 0))}%` },
                      ]}
                    />
                  </View>
                </View>
                <Text style={styles.commVal}>{formatRupees(item.revenue)}</Text>
              </View>
            ))}
          </View>
        )}

        {/* Data-Driven Insights */}
        {insights.length > 0 && (
          <LinearGradient colors={['#fffbeb', '#fef3c7']} style={styles.insightCard}>
            <MaterialCommunityIcons name="lightbulb-on-outline" size={20} color="#d97706" />
            <View style={{ flex: 1, marginLeft: 12, gap: 6 }}>
              <Text style={styles.insightLabel}>KEY INSIGHTS ({periodLabel.toUpperCase()})</Text>
              {insights.map((line: string, idx: number) => (
                <Text key={idx} style={styles.insightText}>
                  • {line}
                </Text>
              ))}
            </View>
          </LinearGradient>
        )}

        <View style={{ height: 36 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f5efe6' },
  loader: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#f5efe6',
    gap: 12,
  },
  loaderText: { fontSize: 13, color: '#059669', fontWeight: '600' },

  errorFullWrap: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 28, gap: 10 },
  errorFullTitle: { fontSize: 19, fontWeight: '800', color: '#0f172a' },
  errorFullText: { fontSize: 13, color: '#64748b', textAlign: 'center' },
  retryBtn: {
    marginTop: 8,
    backgroundColor: '#059669',
    paddingHorizontal: 24,
    paddingVertical: 11,
    borderRadius: 10,
  },
  retryBtnText: { color: '#fff', fontWeight: '800', fontSize: 14 },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerMid: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  headerTitle: { fontSize: 15, fontWeight: '800', color: '#0f172a' },

  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#fef2f2',
    borderBottomWidth: 1,
    borderBottomColor: '#fecaca',
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  errorBannerText: { fontSize: 12, color: '#b91c1c', flex: 1, marginRight: 10 },
  errorBannerRetry: { fontSize: 12, fontWeight: '800', color: '#b91c1c' },

  scroll: { padding: 16 },

  heroCard: {
    borderRadius: 22,
    padding: 20,
    marginBottom: 14,
    overflow: 'hidden',
    elevation: 6,
  },
  heroBlob: {
    position: 'absolute',
    right: -40,
    top: -40,
    width: 140,
    height: 140,
    borderRadius: 70,
    backgroundColor: 'rgba(245,158,11,0.12)',
  },
  heroTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  heroLabel: { color: '#6ee7b7', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  heroPeriodTag: { color: '#d1fae5', fontSize: 10, fontWeight: '700' },
  heroValue: { color: '#fff', fontSize: 30, fontWeight: '900', letterSpacing: -0.8, marginBottom: 8 },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16 },
  heroPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
  },
  heroPillText: { fontSize: 11, fontWeight: '700' },
  heroCaveat: { color: '#a7f3d0', fontSize: 10, fontWeight: '600' },
  heroStats: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.2)',
    borderRadius: 12,
    padding: 11,
  },
  heroStat: { flex: 1, alignItems: 'center' },
  heroStatVal: { color: '#fff', fontSize: 13, fontWeight: '800' },
  heroStatLbl: { color: '#a7f3d0', fontSize: 9, fontWeight: '600', marginTop: 2 },
  heroStatSep: { width: 1, height: 24, backgroundColor: 'rgba(255,255,255,0.14)' },

  // Working Capital Card
  wcCard: {
    backgroundColor: '#fff',
    borderRadius: 18,
    padding: 15,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  wcHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  wcTitle: { fontSize: 13, fontWeight: '800', color: '#0f172a' },
  ledgerLinkBtn: {
    backgroundColor: '#eff6ff',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  ledgerLinkText: { fontSize: 11, fontWeight: '800', color: '#1d4ed8' },
  wcRow: { flexDirection: 'row', gap: 10 },
  wcBox: { flex: 1, padding: 12, borderRadius: 12, borderWidth: 1 },
  wcBoxGreen: { backgroundColor: '#f0fdf4', borderColor: '#bbf7d0' },
  wcBoxRed: { backgroundColor: '#fef2f2', borderColor: '#fecaca' },
  wcBoxLabel: { fontSize: 11, fontWeight: '700', color: '#475569' },
  wcBoxValue: { fontSize: 17, fontWeight: '900', marginTop: 3 },
  wcOverdue: { fontSize: 10, fontWeight: '700', color: '#b91c1c', marginTop: 3 },
  wcMiniRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
  },
  wcMiniText: { fontSize: 11, color: '#64748b' },
  wcMiniBold: { fontWeight: '800', color: '#0f172a' },

  // Channel Split
  channelRow: { flexDirection: 'row', gap: 10, marginBottom: 12 },
  channelCard: {
    flex: 1,
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  channelLabel: { fontSize: 10, fontWeight: '700', color: '#64748b', textTransform: 'uppercase' },
  channelVal: { fontSize: 16, fontWeight: '800', color: '#0f172a', marginTop: 3 },
  channelSub: { fontSize: 11, color: '#475569', marginTop: 2, fontWeight: '600' },

  // KPI Grid
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10, marginBottom: 16 },
  kpiCard: {
    width: (W - 42) / 2,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(15,23,42,0.05)',
  },
  kpiIconWrap: { width: 34, height: 34, borderRadius: 10, justifyContent: 'center', alignItems: 'center', marginBottom: 8 },
  kpiValue: { fontSize: 19, fontWeight: '800', color: '#0f172a' },
  kpiLabel: { fontSize: 11, color: '#475569', fontWeight: '600', marginTop: 2 },
  kpiSub: { fontSize: 10, color: '#64748b', marginTop: 2 },

  // Period Toggle & Charts
  periodRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: '#0f172a' },
  periodToggle: { flexDirection: 'row', backgroundColor: '#e2e8f0', borderRadius: 10, padding: 3 },
  periodBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 },
  periodBtnActive: { backgroundColor: '#fff', elevation: 2 },
  periodText: { fontSize: 11, fontWeight: '700', color: '#64748b' },
  periodTextActive: { color: '#0f172a' },

  chartCard: {
    backgroundColor: '#fff',
    borderRadius: 18,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  chartTitle: { fontSize: 13, fontWeight: '800', color: '#0f172a', marginBottom: 12 },
  emptyChart: { alignItems: 'center', justifyContent: 'center', paddingVertical: 32, gap: 6 },
  emptyChartText: { fontSize: 12, color: '#94a3b8', fontWeight: '500' },

  commRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  commRank: { width: 24, height: 24, borderRadius: 7, backgroundColor: '#f1f5f9', justifyContent: 'center', alignItems: 'center', marginRight: 8 },
  commRankText: { fontSize: 10, fontWeight: '800', color: '#475569' },
  commName: { fontSize: 12, fontWeight: '700', color: '#1e293b', width: 88 },
  commBarBg: { height: 6, backgroundColor: '#f1f5f9', borderRadius: 4, overflow: 'hidden' },
  commBarFill: { height: 6, backgroundColor: '#059669', borderRadius: 4 },
  commVal: { fontSize: 12, fontWeight: '800', color: '#0f172a' },

  insightCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    padding: 15,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#fde68a',
  },
  insightLabel: { fontSize: 10, fontWeight: '800', color: '#92400e', letterSpacing: 0.8 },
  insightText: { fontSize: 12, color: '#78350f', lineHeight: 18 },
});