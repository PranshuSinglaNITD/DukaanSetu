import React, { useState, useEffect, useCallback, useContext } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  FlatList,
  Platform,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
// @ts-ignore - Expo legacy FileSystem API for downloadAsync
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as SecureStore from 'expo-secure-store';
import { AuthContext } from '../context/AuthContext';
import apiClient from '../api/client';

type QuickPreset = 'ALL' | '7D' | '30D' | 'MONTH' | 'CUSTOM';
type LedgerFilter = 'ALL' | 'TO_PAY' | 'TO_RECEIVE' | 'SETTLED';

interface LedgerRow {
  id: string;
  source?: string;
  type: string;
  direction: 'INFLOW' | 'OUTFLOW' | string;
  bucket: 'TO_PAY' | 'TO_RECEIVE' | 'SETTLED' | string;
  name: string;
  partyName?: string;
  qty?: number | null;
  unit?: string | null;
  total: number;
  paidAmount?: number;
  pendingAmount?: number;
  paymentStatus: string;
  isOverdue?: boolean;
  date: string;
  dueDate?: string | null;
  referenceNo?: string | null;
  note?: string | null;
}

interface LedgerSummary {
  inflow: number;
  outflow: number;
  balance: number;
  toReceive: number;
  toPay: number;
  overdueToReceive: number;
  overdueToPay: number;
  pendingOrdersValue: number;
}

const API_BASE_URL = (apiClient.defaults.baseURL || '').replace(/\/$/, '');
const EXPORT_ENDPOINT_PREFIX = '/analytics/export';

const formatRupees = (val: unknown) =>
  `₹${Number(val || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const formatDateParam = (dateObj: Date) => {
  const yyyy = dateObj.getFullYear();
  const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
  const dd = String(dateObj.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

const formatDisplayDate = (dateObj: Date) =>
  dateObj.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

const getStatusBadgeStyle = (status: string, isOverdue?: boolean) => {
  if (isOverdue) return { bg: '#FEE2E2', text: '#991B1B' };
  const normalized = status.toUpperCase();
  if (normalized === 'PAID' || normalized === 'SETTLED' || normalized === 'ADJUSTED') {
    return { bg: '#DCFCE7', text: '#15803D' };
  }
  if (['PARTIAL', 'PARTIALLY_PAID', 'PROVISIONAL', 'PENDING'].includes(normalized)) {
    return { bg: '#FEF3C7', text: '#B45309' };
  }
  return { bg: '#FEE2E2', text: '#B91C1C' };
};

export default function LedgerPreviewScreen({ navigation }: any) {
  // @ts-ignore
  const { logout } = useContext(AuthContext);

  const [ledgerData, setLedgerData] = useState<LedgerRow[]>([]);
  const [counts, setCounts] = useState<Record<LedgerFilter, number>>({
    ALL: 0,
    TO_PAY: 0,
    TO_RECEIVE: 0,
    SETTLED: 0,
  });
  const [summary, setSummary] = useState<LedgerSummary>({
    inflow: 0,
    outflow: 0,
    balance: 0,
    toReceive: 0,
    toPay: 0,
    overdueToReceive: 0,
    overdueToPay: 0,
    pendingOrdersValue: 0,
  });

  const [activeFilter, setActiveFilter] = useState<LedgerFilter>('ALL');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [activePreset, setActivePreset] = useState<QuickPreset>('ALL');
  const [startDate, setStartDate] = useState<Date | null>(null);
  const [endDate, setEndDate] = useState<Date | null>(null);
  const [pickerConfig, setPickerConfig] = useState<{ show: boolean; mode: 'start' | 'end' }>({
    show: false,
    mode: 'start',
  });

  const handleSessionExpired = useCallback(async () => {
    Alert.alert('Session Expired', 'Please log in again to continue.');
    if (typeof logout === 'function') {
      await logout();
    } else {
      await SecureStore.deleteItemAsync('userToken');
    }
  }, [logout]);

  const fetchPreviewData = useCallback(
    async (silent = false) => {
      if (!silent) setIsLoading(true);
      setErrorMsg(null);

      try {
        const params: Record<string, string> = { filter: activeFilter };
        if (startDate && endDate) {
          params.startDate = formatDateParam(startDate);
          params.endDate = formatDateParam(endDate);
        }

        const response = await apiClient.get(`${EXPORT_ENDPOINT_PREFIX}/ledger-data`, { params });
        const json = response.data;

        if (json?.status === 'success') {
          setLedgerData(Array.isArray(json.data) ? json.data : []);
          if (json.counts) setCounts(json.counts);
          const inflow = Number(json.totalInflow ?? 0);
          const outflow = Number(json.totalOutflow ?? 0);
          setSummary({
            inflow,
            outflow,
            balance: json.balance !== undefined ? Number(json.balance) : inflow - outflow,
            toReceive: Number(json.totalToReceive ?? 0),
            toPay: Number(json.totalToPay ?? 0),
            overdueToReceive: Number(json.overdueToReceive ?? 0),
            overdueToPay: Number(json.overdueToPay ?? 0),
            pendingOrdersValue: Number(json.pendingOrdersValue ?? 0),
          });
        } else {
          setErrorMsg(json?.error || 'Failed to load ledger data.');
        }
      } catch (error: any) {
        if (error?.response?.status === 401) {
          await handleSessionExpired();
          return;
        }
        const msg =
          error?.response?.data?.error || error?.message || 'Could not connect to the server.';
        setErrorMsg(msg);
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [startDate, endDate, activeFilter, handleSessionExpired]
  );

  useEffect(() => {
    if ((startDate && endDate) || (!startDate && !endDate)) {
      fetchPreviewData(false);
    }
  }, [startDate, endDate, activeFilter, fetchPreviewData]);

  const onRefresh = () => {
    setIsRefreshing(true);
    fetchPreviewData(true);
  };

  const applyPreset = (preset: QuickPreset) => {
    setActivePreset(preset);
    const today = new Date();
    if (preset === 'ALL') {
      setStartDate(null);
      setEndDate(null);
    } else if (preset === '7D') {
      const from = new Date();
      from.setDate(today.getDate() - 6);
      setStartDate(from);
      setEndDate(today);
    } else if (preset === '30D') {
      const from = new Date();
      from.setDate(today.getDate() - 29);
      setStartDate(from);
      setEndDate(today);
    } else if (preset === 'MONTH') {
      setStartDate(new Date(today.getFullYear(), today.getMonth(), 1));
      setEndDate(today);
    }
  };

  const onDateChange = (event: DateTimePickerEvent, newDate?: Date) => {
    const currentMode = pickerConfig.mode;
    if (Platform.OS === 'android') {
      setPickerConfig((prev) => ({ ...prev, show: false }));
    }
    if (event.type === 'dismissed' || !newDate) return;
    setActivePreset('CUSTOM');
    if (currentMode === 'start') {
      setStartDate(newDate);
      if (endDate && newDate > endDate) setEndDate(null);
    } else {
      setEndDate(newDate);
    }
  };

  const handleDownloadPDF = async () => {
    if (!API_BASE_URL) {
      return Alert.alert('Configuration Error', 'API base URL is not configured.');
    }
    const baseDir = FileSystem.cacheDirectory ?? FileSystem.documentDirectory;
    if (!baseDir) {
      return Alert.alert('Storage Error', 'No writable local directory available.');
    }

    setIsDownloading(true);
    let targetUri = '';

    try {
      const token = await SecureStore.getItemAsync('userToken');
      if (!token) {
        await handleSessionExpired();
        return;
      }

      const rangeSuffix =
        startDate && endDate
          ? `${formatDateParam(startDate)}_to_${formatDateParam(endDate)}`
          : 'AllTime';
      targetUri = `${baseDir}DukaanSetu_${activeFilter}_${rangeSuffix}_${Date.now()}.pdf`;

      const qs: string[] = [`filter=${encodeURIComponent(activeFilter)}`];
      if (startDate && endDate) {
        qs.push(`startDate=${encodeURIComponent(formatDateParam(startDate))}`);
        qs.push(`endDate=${encodeURIComponent(formatDateParam(endDate))}`);
      }
      const queryUrl = `${API_BASE_URL}${EXPORT_ENDPOINT_PREFIX}/ledger-pdf?${qs.join('&')}`;

      const result = await FileSystem.downloadAsync(queryUrl, targetUri, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (result.status === 401) {
        await FileSystem.deleteAsync(targetUri, { idempotent: true });
        await handleSessionExpired();
        return;
      }
      if (result.status !== 200) {
        await FileSystem.deleteAsync(targetUri, { idempotent: true });
        Alert.alert('Export Failed', `Server returned HTTP ${result.status}.`);
        return;
      }

      const canShare = await Sharing.isAvailableAsync();
      if (!canShare) {
        Alert.alert('PDF Saved', `Exported to:\n${result.uri}`);
        return;
      }
      await Sharing.shareAsync(result.uri, {
        UTI: 'com.adobe.pdf',
        mimeType: 'application/pdf',
        dialogTitle: 'Export Master Ledger PDF',
      });
    } catch (error: any) {
      if (targetUri) {
        await FileSystem.deleteAsync(targetUri, { idempotent: true }).catch(() => {});
      }
      Alert.alert('Export Error', error?.message || 'Failed to download PDF.');
    } finally {
      setIsDownloading(false);
    }
  };

  const inspectRow = (item: LedgerRow) => {
    const lines = [
      `Party: ${item.partyName || '—'}`,
      `Status: ${item.paymentStatus.replace(/_/g, ' ')}${item.isOverdue ? ' (OVERDUE)' : ''}`,
      `Total: ${formatRupees(item.total)}`,
      item.paidAmount !== undefined ? `Paid: ${formatRupees(item.paidAmount)}` : null,
      item.pendingAmount ? `Pending: ${formatRupees(item.pendingAmount)}` : null,
      item.dueDate ? `Due Date: ${new Date(item.dueDate).toLocaleDateString('en-IN')}` : null,
      item.referenceNo ? `Ref: ${item.referenceNo}` : null,
      item.note ? `Note: ${item.note}` : null,
    ].filter(Boolean);

    Alert.alert(item.name || 'Transaction Details', lines.join('\n'));
  };

  const renderTransaction = ({ item }: { item: LedgerRow }) => {
    const isInflow = item.direction === 'INFLOW';
    const isAdjustment = item.type === 'CREDIT_ADJUSTMENT';
    const statusStyle = getStatusBadgeStyle(item.paymentStatus, item.isOverdue);
    const hasPending = Number(item.pendingAmount || 0) > 0 && item.bucket !== 'SETTLED';

    const dateStr = item.date
      ? new Date(item.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
      : '—';
    const dueStr = item.dueDate
      ? ` • Due ${new Date(item.dueDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`
      : '';
    const qtyStr = item.qty !== null && item.qty !== undefined ? ` • ${item.qty} ${item.unit || ''}` : '';

    return (
      <TouchableOpacity style={styles.row} activeOpacity={0.8} onPress={() => inspectRow(item)}>
        <View style={styles.colLeft}>
          <Text style={styles.itemName} numberOfLines={1}>
            {item.name}
          </Text>
          <Text style={styles.partySub} numberOfLines={1}>
            {item.partyName || 'Counterparty'}
          </Text>
          <Text style={[styles.itemMeta, item.isOverdue && styles.textRed]} numberOfLines={1}>
            {dateStr}
            {qtyStr}
            {dueStr}
          </Text>
        </View>

        <View style={styles.colRight}>
          <Text
            style={[
              styles.amount,
              isAdjustment ? styles.textAmber : isInflow ? styles.textGreen : styles.textRed,
            ]}
          >
            {isAdjustment ? '−' : isInflow ? '+' : '−'}
            {formatRupees(hasPending ? item.pendingAmount : item.total)}
          </Text>
          {hasPending && Number(item.paidAmount || 0) > 0 && (
            <Text style={styles.paidNote}>of {formatRupees(item.total)}</Text>
          )}
          <View style={styles.badgeRow}>
            <View style={[styles.badge, { backgroundColor: statusStyle.bg }]}>
              <Text style={[styles.badgeText, { color: statusStyle.text }]}>
                {item.isOverdue ? 'OVERDUE' : item.paymentStatus.replace(/_/g, ' ')}
              </Text>
            </View>
            {item.bucket === 'TO_PAY' && (
              <View style={[styles.badge, styles.badgeRed]}>
                <Text style={[styles.badgeText, styles.textRed]}>TO PAY</Text>
              </View>
            )}
            {item.bucket === 'TO_RECEIVE' && (
              <View style={[styles.badge, styles.badgeAmber]}>
                <Text style={[styles.badgeText, styles.textAmber]}>TO GET</Text>
              </View>
            )}
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  const hasPartialRange = Boolean(startDate && !endDate);
  const filterLabels: Record<LedgerFilter, string> = {
    ALL: 'Complete',
    TO_PAY: 'To Pay',
    TO_RECEIVE: 'To Receive',
    SETTLED: 'Settled',
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.iconBtn} onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={22} color="#0F172A" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Master Ledger</Text>
        <TouchableOpacity style={styles.iconBtn} onPress={onRefresh}>
          <Ionicons name="refresh-outline" size={20} color="#475569" />
        </TouchableOpacity>
      </View>

      {/* Date Filters */}
      <View style={styles.filterContainer}>
        <View style={styles.presetRow}>
          {(
            [
              { key: 'ALL', label: 'All Time' },
              { key: '7D', label: '7 Days' },
              { key: '30D', label: '30 Days' },
              { key: 'MONTH', label: 'This Month' },
            ] as { key: QuickPreset; label: string }[]
          ).map((p) => (
            <TouchableOpacity
              key={p.key}
              style={[styles.presetChip, activePreset === p.key && styles.presetChipActive]}
              onPress={() => applyPreset(p.key)}
            >
              <Text style={[styles.presetText, activePreset === p.key && styles.presetTextActive]}>
                {p.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.dateRow}>
          <TouchableOpacity
            style={styles.dateBox}
            onPress={() => setPickerConfig({ show: true, mode: 'start' })}
          >
            <Text style={styles.dateLabel}>From</Text>
            <Text style={styles.dateValue}>
              {startDate ? formatDisplayDate(startDate) : 'Select'}
            </Text>
          </TouchableOpacity>
          <Ionicons name="arrow-forward" size={14} color="#94A3B8" />
          <TouchableOpacity
            style={[styles.dateBox, !startDate && styles.dateBoxDisabled]}
            onPress={() => setPickerConfig({ show: true, mode: 'end' })}
            disabled={!startDate}
          >
            <Text style={styles.dateLabel}>To</Text>
            <Text style={styles.dateValue}>
              {endDate ? formatDisplayDate(endDate) : 'Select'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {pickerConfig.show && (
        <View style={styles.pickerWrap}>
          {Platform.OS === 'ios' && (
            <View style={styles.iosPickerBar}>
              <Text style={styles.iosPickerTitle}>
                Select {pickerConfig.mode === 'start' ? 'Start' : 'End'} Date
              </Text>
              <TouchableOpacity
                onPress={() => setPickerConfig((prev) => ({ ...prev, show: false }))}
              >
                <Text style={styles.iosPickerDone}>Done</Text>
              </TouchableOpacity>
            </View>
          )}
          <DateTimePicker
            value={
              pickerConfig.mode === 'start'
                ? startDate || new Date()
                : endDate || startDate || new Date()
            }
            mode="date"
            display={Platform.OS === 'ios' ? 'spinner' : 'default'}
            onChange={onDateChange}
            minimumDate={pickerConfig.mode === 'end' && startDate ? startDate : undefined}
            maximumDate={new Date()}
          />
        </View>
      )}

      {/* Unified Filter Tabs */}
      <View style={styles.tabRow}>
        {(['ALL', 'TO_PAY', 'TO_RECEIVE', 'SETTLED'] as LedgerFilter[]).map((key) => {
          const active = activeFilter === key;
          const label =
            key === 'ALL'
              ? `All (${counts.ALL})`
              : key === 'TO_PAY'
                ? `To Pay (${counts.TO_PAY})`
                : key === 'TO_RECEIVE'
                  ? `To Get (${counts.TO_RECEIVE})`
                  : `Settled (${counts.SETTLED})`;
          return (
            <TouchableOpacity
              key={key}
              style={[styles.tabChip, active && styles.tabChipActive]}
              onPress={() => setActiveFilter(key)}
            >
              <Text style={[styles.tabChipText, active && styles.tabChipTextActive]}>
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {errorMsg && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{errorMsg}</Text>
          <TouchableOpacity onPress={() => fetchPreviewData(false)}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}

      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#1E3A8A" />
        </View>
      ) : (
        <FlatList
          data={ledgerData}
          keyExtractor={(item) => item.id}
          renderItem={renderTransaction}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={onRefresh} />}
          ListHeaderComponent={
            <View style={styles.summaryWrap}>
              {/* Pending Obligations (NOT mixed into cash flow) */}
              <View style={styles.pendingRow}>
                <TouchableOpacity
                  style={[styles.pendingCard, styles.pendingGreen]}
                  onPress={() => setActiveFilter('TO_RECEIVE')}
                >
                  <Text style={styles.pendingLabel}>TO RECEIVE (PENDING)</Text>
                  <Text style={[styles.pendingValue, styles.textGreen]} numberOfLines={1}>
                    {formatRupees(summary.toReceive)}
                  </Text>
                  {summary.overdueToReceive > 0 && (
                    <Text style={styles.overdueTag}>
                      {formatRupees(summary.overdueToReceive)} overdue
                    </Text>
                  )}
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.pendingCard, styles.pendingRed]}
                  onPress={() => setActiveFilter('TO_PAY')}
                >
                  <Text style={styles.pendingLabel}>TO PAY (PENDING)</Text>
                  <Text style={[styles.pendingValue, styles.textRed]} numberOfLines={1}>
                    {formatRupees(summary.toPay)}
                  </Text>
                  {summary.overdueToPay > 0 && (
                    <Text style={styles.overdueTag}>
                      {formatRupees(summary.overdueToPay)} overdue
                    </Text>
                  )}
                </TouchableOpacity>
              </View>

              {/* Settled Cash Flow */}
              <View style={styles.cashRow}>
                <View style={styles.cashCard}>
                  <Text style={styles.cashLabel}>Cash In</Text>
                  <Text style={[styles.cashValue, styles.textGreen]} numberOfLines={1}>
                    {formatRupees(summary.inflow)}
                  </Text>
                </View>
                <View style={styles.cashCard}>
                  <Text style={styles.cashLabel}>Cash Out</Text>
                  <Text style={[styles.cashValue, styles.textRed]} numberOfLines={1}>
                    {formatRupees(summary.outflow)}
                  </Text>
                </View>
                <View style={styles.cashCard}>
                  <Text style={styles.cashLabel}>Net Cash</Text>
                  <Text
                    style={[
                      styles.cashValue,
                      summary.balance >= 0 ? styles.textGreen : styles.textRed,
                    ]}
                    numberOfLines={1}
                  >
                    {summary.balance < 0 ? '−' : ''}
                    {formatRupees(Math.abs(summary.balance))}
                  </Text>
                </View>
              </View>

              {summary.pendingOrdersValue > 0 && (
                <Text style={styles.unbilledHint}>
                  Includes undispatched / credit-held orders worth {formatRupees(summary.pendingOrdersValue)} (not billed to Khata yet).
                </Text>
              )}
            </View>
          }
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <Ionicons name="document-text-outline" size={44} color="#CBD5E1" />
              <Text style={styles.emptyText}>
                No {filterLabels[activeFilter].toLowerCase()} records in this range.
              </Text>
            </View>
          }
        />
      )}

      {/* Footer Export */}
      <View style={styles.footer}>
        <TouchableOpacity
          style={[
            styles.exportBtn,
            (isDownloading || hasPartialRange) && styles.exportBtnDisabled,
          ]}
          onPress={handleDownloadPDF}
          disabled={isDownloading || hasPartialRange}
          activeOpacity={0.85}
        >
          {isDownloading ? (
            <ActivityIndicator color="#FFF" />
          ) : (
            <>
              <MaterialIcons name="picture-as-pdf" size={20} color="#FFF" />
              <Text style={styles.exportBtnText}>
                Download {filterLabels[activeFilter]} PDF
              </Text>
            </>
          )}
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },

  header: {
    flexDirection: 'row',
    height: 54,
    backgroundColor: '#FFF',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  iconBtn: { width: 38, height: 38, justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A' },

  filterContainer: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#DBEAFE',
  },
  presetRow: { flexDirection: 'row', gap: 6, marginBottom: 8 },
  presetChip: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    alignItems: 'center',
  },
  presetChipActive: { backgroundColor: '#1E3A8A', borderColor: '#1E3A8A' },
  presetText: { fontSize: 11, fontWeight: '700', color: '#1E3A8A' },
  presetTextActive: { color: '#FFF' },

  dateRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dateBox: {
    backgroundColor: '#FFF',
    flex: 1,
    paddingVertical: 7,
    paddingHorizontal: 11,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  dateBoxDisabled: { backgroundColor: '#F1F5F9', borderColor: '#E2E8F0', opacity: 0.7 },
  dateLabel: { fontSize: 9, fontWeight: '700', color: '#64748B', textTransform: 'uppercase' },
  dateValue: { fontSize: 12, fontWeight: '700', color: '#1E3A8A', marginTop: 1 },

  pickerWrap: { backgroundColor: '#FFF', borderBottomWidth: 1, borderBottomColor: '#E2E8F0' },
  iosPickerBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  iosPickerTitle: { fontSize: 13, fontWeight: '700', color: '#334155' },
  iosPickerDone: { fontSize: 14, fontWeight: '800', color: '#1E3A8A' },

  tabRow: {
    flexDirection: 'row',
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 6,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  tabChip: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  tabChipActive: { backgroundColor: '#0F172A' },
  tabChipText: { fontSize: 10, fontWeight: '800', color: '#475569' },
  tabChipTextActive: { color: '#FFF' },

  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FEF2F2',
    borderBottomWidth: 1,
    borderBottomColor: '#FECACA',
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  errorText: { fontSize: 12, color: '#B91C1C', flex: 1, marginRight: 10 },
  retryText: { fontSize: 12, fontWeight: '800', color: '#B91C1C' },

  listContent: { paddingBottom: 96 },
  summaryWrap: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8 },
  pendingRow: { flexDirection: 'row', gap: 10, marginBottom: 8 },
  pendingCard: { flex: 1, padding: 12, borderRadius: 12, borderWidth: 1 },
  pendingGreen: { backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' },
  pendingRed: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  pendingLabel: { fontSize: 9, fontWeight: '800', color: '#475569', letterSpacing: 0.4 },
  pendingValue: { fontSize: 18, fontWeight: '900', marginTop: 3 },
  overdueTag: { fontSize: 10, fontWeight: '700', color: '#B91C1C', marginTop: 2 },

  cashRow: { flexDirection: 'row', gap: 8 },
  cashCard: {
    flex: 1,
    backgroundColor: '#FFF',
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  cashLabel: { fontSize: 10, fontWeight: '700', color: '#64748B', textTransform: 'uppercase' },
  cashValue: { fontSize: 14, fontWeight: '800', marginTop: 2 },
  unbilledHint: { fontSize: 11, color: '#64748B', marginTop: 8, fontStyle: 'italic' },

  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFF',
    padding: 14,
    marginHorizontal: 16,
    marginBottom: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  colLeft: { flex: 1, paddingRight: 10 },
  colRight: { alignItems: 'flex-end' },
  itemName: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  partySub: { fontSize: 12, fontWeight: '600', color: '#475569', marginTop: 2 },
  itemMeta: { fontSize: 11, color: '#64748B', marginTop: 2 },
  amount: { fontSize: 15, fontWeight: '800' },
  paidNote: { fontSize: 10, color: '#64748B', marginTop: 1 },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 4, marginTop: 5 },
  badge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5 },
  badgeRed: { backgroundColor: '#FEE2E2' },
  badgeAmber: { backgroundColor: '#FEF3C7' },
  badgeText: { fontSize: 9, fontWeight: '800' },

  textGreen: { color: '#15803D' },
  textRed: { color: '#DC2626' },
  textAmber: { color: '#B45309' },

  emptyWrap: { alignItems: 'center', justifyContent: 'center', paddingTop: 48, paddingHorizontal: 24 },
  emptyText: { textAlign: 'center', marginTop: 10, color: '#94A3B8', fontSize: 14 },

  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: 'rgba(248,250,252,0.95)',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  exportBtn: {
    backgroundColor: '#1E3A8A',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 12,
    elevation: 2,
  },
  exportBtnDisabled: { backgroundColor: '#94A3B8' },
  exportBtnText: { color: '#FFF', fontSize: 15, fontWeight: '800', marginLeft: 8 },
});