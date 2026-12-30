import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  SafeAreaView,
  ActivityIndicator,
  Alert,
  Modal,
  TextInput,
  RefreshControl,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Switch,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
// Verify this path matches your Axios apiClient file (e.g. '../api/apiClient' or '../services/api')
import apiClient from '../api/client';

type PaymentMode = 'CASH' | 'UPI_MANUAL' | 'CHEQUE' | 'NEFT';

interface AgingBucketsPaise {
  current: number;
  days1to15: number;
  days16to30: number;
  days31to45: number;
  days45Plus: number;
}

interface KhataItem {
  id: string;
  name: string;
  phone?: string;
  amountDue: number;
  creditLimit?: number;
  date: string;
  type: 'OFFLINE_SALE' | 'B2B_TRANSACTION' | 'B2B_CREDIT_ACCOUNT';
  retailerId?: string;
  wholesalerId?: string;
  targetSellerId?: string;
}

interface KhataSummary {
  toReceive: number;
  toPay: number;
  agingBucketsPaise: AgingBucketsPaise;
  debtors: KhataItem[];
  creditors: KhataItem[];
}

const EMPTY_BUCKETS: AgingBucketsPaise = {
  current: 0,
  days1to15: 0,
  days16to30: 0,
  days31to45: 0,
  days45Plus: 0,
};

const PAYMENT_MODES: { key: PaymentMode; label: string }[] = [
  { key: 'CASH', label: 'Cash' },
  { key: 'UPI_MANUAL', label: 'UPI' },
  { key: 'NEFT', label: 'NEFT' },
  { key: 'CHEQUE', label: 'Cheque' },
];

const formatRupees = (val: number) =>
  `₹${Number(val || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const formatPaise = (paise: number) => formatRupees((paise || 0) / 100);

const makeIdempotencyKey = (prefix: string) =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export default function KhataScreen() {
  const [summary, setSummary] = useState<KhataSummary>({
    toReceive: 0,
    toPay: 0,
    agingBucketsPaise: EMPTY_BUCKETS,
    debtors: [],
    creditors: [],
  });
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState<'GET' | 'GIVE'>('GET');

  // ── Payment / Collection Modal State ──
  const [paymentModalVisible, setPaymentModalVisible] = useState(false);
  const [activeTransaction, setActiveTransaction] = useState<KhataItem | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('CASH');
  const [referenceNo, setReferenceNo] = useState('');
  const [paymentNote, setPaymentNote] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // ── Credit Limit Config Modal State ──
  const [limitModalVisible, setLimitModalVisible] = useState(false);
  const [limitTarget, setLimitTarget] = useState<KhataItem | null>(null);
  const [limitRupees, setLimitRupees] = useState('');
  const [termDays, setTermDays] = useState('15');
  const [maxOverdueDays, setMaxOverdueDays] = useState('30');
  const [autoHoldEnabled, setAutoHoldEnabled] = useState(true);
  const [isSavingLimit, setIsSavingLimit] = useState(false);

  // ── Party Ledger Statement Modal State ──
  const [ledgerModalVisible, setLedgerModalVisible] = useState(false);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerData, setLedgerData] = useState<any>(null);

  const getAuthHeaders = async () => {
    const token = await SecureStore.getItemAsync('userToken');
    return { Authorization: `Bearer ${token}` };
  };

  const loadKhata = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const headers = await getAuthHeaders();
      const { data: json } = await apiClient.get('/khata/summary', { headers });

      if (json?.status === 'success') {
        setSummary({
          toReceive: json.data?.toReceive ?? 0,
          toPay: json.data?.toPay ?? 0,
          agingBucketsPaise: json.data?.agingBucketsPaise ?? EMPTY_BUCKETS,
          debtors: json.data?.debtors ?? [],
          creditors: json.data?.creditors ?? [],
        });
      }
    } catch (error: any) {
      const msg = error?.response?.data?.error || 'Could not load Khata data.';
      Alert.alert('Error', msg);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadKhata();
  }, [loadKhata]);

  const onRefresh = () => {
    setIsRefreshing(true);
    loadKhata(true);
  };

  // ── Open Payment Modal (generates 1 stable idempotencyKey per modal attempt) ──
  const handleOpenPaymentModal = (item: KhataItem) => {
    setActiveTransaction(item);
    setPaymentAmount(String(item.amountDue));
    setPaymentMode('CASH');
    setReferenceNo('');
    setPaymentNote('');
    setIdempotencyKey(makeIdempotencyKey(`khata-${item.id.slice(0, 8)}`));
    setPaymentModalVisible(true);
  };

  // ── Submit Payment (routes B2B_CREDIT_ACCOUNT vs Legacy Installment) ──
  const submitPayment = async () => {
    if (!activeTransaction) return;

    const amount = parseFloat(paymentAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return Alert.alert('Invalid Amount', 'Please enter a valid positive payment amount.');
    }
    if (amount > activeTransaction.amountDue + 0.001) {
      return Alert.alert('Amount Too High', 'Payment cannot exceed the pending due.');
    }

    setIsSubmitting(true);
    try {
      const headers = await getAuthHeaders();

      if (activeTransaction.type === 'B2B_CREDIT_ACCOUNT') {
        const amountPaise = Math.round(amount * 100);
        const keyToUse = referenceNo.trim().length >= 6 ? `utr:${referenceNo.trim()}` : idempotencyKey;

        const { data: json } = await apiClient.post(
          '/khata/b2b-payment',
          {
            retailerId: activeTransaction.retailerId,
            amountPaise,
            paymentMode,
            referenceNo: referenceNo.trim() || undefined,
            idempotencyKey: keyToUse,
            note: paymentNote.trim() || undefined,
          },
          { headers }
        );

        if (json?.status === 'success') {
          const allocs = json.data?.allocations || [];
          const allocSummary =
            allocs.length > 0
              ? `\n\nFIFO Allocation:\n${allocs
                  .map(
                    (a: any, i: number) =>
                      `• Invoice #${i + 1}: ${formatPaise(a.appliedPaise)} (${a.newStatus})`
                  )
                  .join('\n')}`
              : '';

          Alert.alert(
            json.deduplicated ? 'Already Recorded' : 'Collection Recorded',
            `${json.message}${allocSummary}`
          );
          setPaymentModalVisible(false);
          loadKhata(true);
        }
      } else {
        const { data: json } = await apiClient.post(
          '/khata/installment',
          {
            transactionId: activeTransaction.id,
            type: activeTransaction.type,
            paymentAmount: amount,
            method: paymentMode === 'UPI_MANUAL' ? 'UPI' : paymentMode,
          },
          { headers }
        );

        if (json?.status === 'success') {
          Alert.alert('Success', json.message || 'Payment recorded successfully!');
          setPaymentModalVisible(false);
          loadKhata(true);
        }
      }
    } catch (error: any) {
      const msg = error?.response?.data?.error || 'Network connection failed.';
      Alert.alert('Payment Error', msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  // ── Open Party Ledger Statement Modal ──
  const openPartyLedger = async (accountId: string) => {
    setLedgerModalVisible(true);
    setLedgerLoading(true);
    setLedgerData(null);
    try {
      const headers = await getAuthHeaders();
      const { data: json } = await apiClient.get(`/khata/ledger/${accountId}`, { headers });
      if (json?.status === 'success') {
        setLedgerData(json.data);
      }
    } catch (error: any) {
      Alert.alert('Error', error?.response?.data?.error || 'Could not load party ledger.');
      setLedgerModalVisible(false);
    } finally {
      setLedgerLoading(false);
    }
  };

  // ── Open Credit Limit Settings Modal ──
  const openCreditLimitModal = async (item: KhataItem) => {
    setLimitTarget(item);
    setLimitRupees(item.creditLimit ? String(item.creditLimit) : '0');
    setTermDays('15');
    setMaxOverdueDays('30');
    setAutoHoldEnabled(true);
    setLimitModalVisible(true);

    // Fetch exact current settings from the account ledger endpoint
    try {
      const headers = await getAuthHeaders();
      const { data: json } = await apiClient.get(`/khata/ledger/${item.id}`, { headers });
      if (json?.status === 'success' && json.data) {
        setLimitRupees(String((json.data.creditLimitPaise || 0) / 100));
        setTermDays(String(json.data.creditTermDays ?? 15));
        setMaxOverdueDays(String(json.data.maxOverdueDays ?? 30));
        setAutoHoldEnabled(Boolean(json.data.autoHoldEnabled));
      }
    } catch {
      // Non-blocking: user can still save updated settings
    }
  };

  const saveCreditLimit = async () => {
    if (!limitTarget?.retailerId) return;

    const limitVal = parseFloat(limitRupees || '0');
    const termVal = parseInt(termDays, 10);
    const overdueVal = parseInt(maxOverdueDays, 10);

    if (!Number.isFinite(limitVal) || limitVal < 0) {
      return Alert.alert('Invalid Limit', 'Credit limit must be 0 or greater.');
    }
    if (!Number.isFinite(termVal) || termVal < 0 || termVal > 365) {
      return Alert.alert('Invalid Terms', 'Credit term days must be between 0 and 365.');
    }
    if (!Number.isFinite(overdueVal) || overdueVal < 0 || overdueVal > 365) {
      return Alert.alert('Invalid Overdue Limit', 'Max overdue days must be between 0 and 365.');
    }

    setIsSavingLimit(true);
    try {
      const headers = await getAuthHeaders();
      await apiClient.put(
        `/khata/credit-accounts/${limitTarget.retailerId}`,
        {
          creditLimitPaise: Math.round(limitVal * 100),
          creditTermDays: termVal,
          maxOverdueDays: overdueVal,
          autoHoldEnabled,
        },
        { headers }
      );
      Alert.alert('Saved', `Updated credit controls for ${limitTarget.name}.`);
      setLimitModalVisible(false);
      loadKhata(true);
    } catch (error: any) {
      Alert.alert('Error', error?.response?.data?.error || 'Failed to update credit terms.');
    } finally {
      setIsSavingLimit(false);
    }
  };

  // ── Aging Summary Strip ──
  const buckets = summary.agingBucketsPaise || EMPTY_BUCKETS;
  const hasAgingData =
    buckets.current +
      buckets.days1to15 +
      buckets.days16to30 +
      buckets.days31to45 +
      buckets.days45Plus >
    0;

  const agingItems = [
    { label: 'Current', value: buckets.current, color: '#059669', bg: '#ECFDF5' },
    { label: '1-15d', value: buckets.days1to15, color: '#D97706', bg: '#FFFBEB' },
    { label: '16-30d', value: buckets.days16to30, color: '#EA580C', bg: '#FFF7ED' },
    { label: '31-45d', value: buckets.days31to45, color: '#DC2626', bg: '#FEF2F2' },
    { label: '45d+', value: buckets.days45Plus, color: '#991B1B', bg: '#FEE2E2' },
  ];

  // ── Render Row ──
  const renderTransaction = ({ item }: { item: KhataItem }) => {
    const isDebtor = activeTab === 'GET';
    const isCreditAccount = item.type === 'B2B_CREDIT_ACCOUNT';
    const date = new Date(item.date).toLocaleDateString('en-IN');

    const hasLimit = isCreditAccount && typeof item.creditLimit === 'number' && item.creditLimit > 0;
    const utilizationPct = hasLimit
      ? Math.min(100, Math.round((item.amountDue / (item.creditLimit as number)) * 100))
      : 0;
    const isNearLimit = utilizationPct >= 80;

    const badgeLabel =
      item.type === 'B2B_CREDIT_ACCOUNT'
        ? 'B2B Ledger'
        : item.type === 'B2B_TRANSACTION'
          ? 'B2B Order'
          : 'Walk-in';

    return (
      <View style={styles.rowCard}>
        <View style={styles.rowTop}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{(item.name || '?').charAt(0).toUpperCase()}</Text>
          </View>

          <View style={styles.info}>
            <View style={styles.nameRow}>
              <Text style={styles.name} numberOfLines={1}>
                {item.name}
              </Text>
              <View style={[styles.typeBadge, isCreditAccount && styles.typeBadgeB2B]}>
                <Text style={[styles.typeBadgeText, isCreditAccount && styles.typeBadgeTextB2B]}>
                  {badgeLabel}
                </Text>
              </View>
            </View>
            <Text style={styles.date}>
              {item.phone ? `${item.phone} • ` : ''}Updated {date}
            </Text>
          </View>

          <View style={styles.amountCol}>
            <Text style={[styles.rowAmount, isDebtor ? styles.textGreen : styles.textRed]}>
              {formatRupees(item.amountDue)}
            </Text>
          </View>
        </View>

        {/* Credit Limit Bar for B2B Accounts */}
        {isDebtor && hasLimit && (
          <View style={styles.limitBarWrapper}>
            <View style={styles.limitBarHeader}>
              <Text style={styles.limitBarLabel}>
                Credit Limit: {formatRupees(item.creditLimit || 0)}
              </Text>
              <Text style={[styles.limitBarPct, isNearLimit && styles.textRed]}>
                {utilizationPct}% used
              </Text>
            </View>
            <View style={styles.limitTrack}>
              <View
                style={[
                  styles.limitFill,
                  {
                    width: `${utilizationPct}%`,
                    backgroundColor: isNearLimit ? '#DC2626' : '#059669',
                  },
                ]}
              />
            </View>
          </View>
        )}

        {/* Action Row */}
        <View style={styles.rowActions}>
          {isCreditAccount && (
            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={() => openPartyLedger(item.id)}
            >
              <Ionicons name="receipt-outline" size={14} color="#334155" />
              <Text style={styles.secondaryBtnText}>Ledger</Text>
            </TouchableOpacity>
          )}

          {isDebtor && isCreditAccount && (
            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={() => openCreditLimitModal(item)}
            >
              <Ionicons name="shield-checkmark-outline" size={14} color="#334155" />
              <Text style={styles.secondaryBtnText}>Credit Limit</Text>
            </TouchableOpacity>
          )}

          {isDebtor || !isCreditAccount ? (
            <TouchableOpacity
              style={[styles.payBtn, isDebtor ? styles.bgGreen : styles.bgRed]}
              onPress={() => handleOpenPaymentModal(item)}
            >
              <Text style={styles.payBtnText}>{isDebtor ? 'Receive' : 'Pay'}</Text>
            </TouchableOpacity>
          ) : (
            <Text style={styles.sellerConfirmHint}>Wholesaler confirms receipt</Text>
          )}
        </View>
      </View>
    );
  };

  if (isLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#1E3A8A" />
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* ─── Header ─── */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Digital KhataBook</Text>
        <Text style={styles.headerSubtitle}>
          Working capital, credit controls &amp; FIFO settlements
        </Text>
      </View>

      {/* ─── Financial Dashboard ─── */}
      <View style={styles.dashboard}>
        <View style={[styles.card, styles.cardGreen]}>
          <View style={styles.cardHeader}>
            <MaterialCommunityIcons name="arrow-bottom-left-thick" size={18} color="#059669" />
            <Text style={styles.cardLabel}>To Receive</Text>
          </View>
          <Text style={styles.cardAmountGreen}>{formatRupees(summary.toReceive)}</Text>
        </View>

        <View style={[styles.card, styles.cardRed]}>
          <View style={styles.cardHeader}>
            <MaterialCommunityIcons name="arrow-top-right-thick" size={18} color="#dc2626" />
            <Text style={styles.cardLabel}>To Pay</Text>
          </View>
          <Text style={styles.cardAmountRed}>{formatRupees(summary.toPay)}</Text>
        </View>
      </View>

      {/* ─── DSO Aging Buckets Strip (Receivables Working Capital) ─── */}
      {activeTab === 'GET' && hasAgingData && (
        <View style={styles.agingSection}>
          <Text style={styles.agingTitle}>RECEIVABLES AGING (DSO)</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.agingRow}
          >
            {agingItems.map((b) => (
              <View key={b.label} style={[styles.agingChip, { backgroundColor: b.bg }]}>
                <Text style={[styles.agingChipLabel, { color: b.color }]}>{b.label}</Text>
                <Text style={[styles.agingChipValue, { color: b.color }]}>
                  {formatPaise(b.value)}
                </Text>
              </View>
            ))}
          </ScrollView>
        </View>
      )}

      {/* ─── Toggle Tabs ─── */}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'GET' && styles.activeTab]}
          onPress={() => setActiveTab('GET')}
        >
          <Text style={[styles.tabText, activeTab === 'GET' && styles.activeTabTextGet]}>
            Receivables ({summary.debtors.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tab, activeTab === 'GIVE' && styles.activeTab]}
          onPress={() => setActiveTab('GIVE')}
        >
          <Text style={[styles.tabText, activeTab === 'GIVE' && styles.activeTabTextGive]}>
            Payables ({summary.creditors.length})
          </Text>
        </TouchableOpacity>
      </View>

      {/* ─── Transaction List ─── */}
      <FlatList
        data={activeTab === 'GET' ? summary.debtors : summary.creditors}
        keyExtractor={(item) => `${item.type}-${item.id}`}
        renderItem={renderTransaction}
        contentContainerStyle={styles.listPadding}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={onRefresh} />}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <MaterialCommunityIcons name="check-circle-outline" size={48} color="#cbd5e1" />
            <Text style={styles.emptyText}>
              No pending {activeTab === 'GET' ? 'receivables' : 'payables'}. You are all settled up!
            </Text>
          </View>
        }
      />

      {/* ─── Modal 1: Record Collection / Payment (FIFO for B2B) ─── */}
      <Modal
        visible={paymentModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setPaymentModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalContent}>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <View style={styles.modalHeader}>
                <View>
                  <Text style={styles.modalTitle}>
                    {activeTab === 'GET' ? 'Record Collection' : 'Record Payment'}
                  </Text>
                  <Text style={styles.modalSubtitle}>{activeTransaction?.name}</Text>
                </View>
                <TouchableOpacity onPress={() => setPaymentModalVisible(false)}>
                  <Ionicons name="close-circle" size={28} color="#94a3b8" />
                </TouchableOpacity>
              </View>

              <View style={styles.dueContainer}>
                <Text style={styles.dueLabel}>Total Pending Balance</Text>
                <Text style={styles.modalDueAmount}>
                  {formatRupees(activeTransaction?.amountDue || 0)}
                </Text>
                {activeTransaction?.type === 'B2B_CREDIT_ACCOUNT' && (
                  <Text style={styles.fifoNote}>
                    Partial payments auto-settle oldest open invoices first (FIFO)
                  </Text>
                )}
              </View>

              <Text style={styles.inputLabel}>Amount (₹)</Text>
              <TextInput
                style={styles.modalInput}
                keyboardType="decimal-pad"
                value={paymentAmount}
                onChangeText={setPaymentAmount}
                placeholder="0.00"
                placeholderTextColor="#94a3b8"
              />

              <Text style={styles.inputLabel}>Payment Mode</Text>
              <View style={styles.modeRow}>
                {PAYMENT_MODES.map((m) => {
                  const selected = paymentMode === m.key;
                  return (
                    <TouchableOpacity
                      key={m.key}
                      style={[styles.modeChip, selected && styles.modeChipActive]}
                      onPress={() => setPaymentMode(m.key)}
                    >
                      <Text style={[styles.modeChipText, selected && styles.modeChipTextActive]}>
                        {m.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {activeTransaction?.type === 'B2B_CREDIT_ACCOUNT' && (
                <>
                  <Text style={styles.inputLabel}>UTR / Cheque Ref (Optional)</Text>
                  <TextInput
                    style={styles.modalInputSmall}
                    value={referenceNo}
                    onChangeText={setReferenceNo}
                    placeholder="e.g. UTR432198765001"
                    placeholderTextColor="#94a3b8"
                    autoCapitalize="characters"
                  />

                  <Text style={styles.inputLabel}>Note (Optional)</Text>
                  <TextInput
                    style={styles.modalInputSmall}
                    value={paymentNote}
                    onChangeText={setPaymentNote}
                    placeholder="e.g. Cash collected by driver"
                    placeholderTextColor="#94a3b8"
                  />
                </>
              )}

              <TouchableOpacity
                style={[styles.submitBtn, activeTab === 'GET' ? styles.bgGreen : styles.bgRed]}
                onPress={submitPayment}
                disabled={isSubmitting}
              >
                {isSubmitting ? (
                  <ActivityIndicator color="#FFF" />
                ) : (
                  <Text style={styles.submitBtnText}>
                    {activeTab === 'GET' ? 'Confirm Receipt' : 'Confirm Payment'}
                  </Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ─── Modal 2: Configure Retailer Credit Limit & Auto-Hold ─── */}
      <Modal
        visible={limitModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setLimitModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalContent}>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <View style={styles.modalHeader}>
                <View>
                  <Text style={styles.modalTitle}>Credit Controls</Text>
                  <Text style={styles.modalSubtitle}>{limitTarget?.name}</Text>
                </View>
                <TouchableOpacity onPress={() => setLimitModalVisible(false)}>
                  <Ionicons name="close-circle" size={28} color="#94a3b8" />
                </TouchableOpacity>
              </View>

              <Text style={styles.inputLabel}>Credit Limit (₹) — 0 for unlimited</Text>
              <TextInput
                style={styles.modalInputSmall}
                keyboardType="numeric"
                value={limitRupees}
                onChangeText={setLimitRupees}
                placeholder="e.g. 100000"
                placeholderTextColor="#94a3b8"
              />

              <View style={styles.twoColRow}>
                <View style={styles.halfCol}>
                  <Text style={styles.inputLabel}>Credit Term (Days)</Text>
                  <TextInput
                    style={styles.modalInputSmall}
                    keyboardType="number-pad"
                    value={termDays}
                    onChangeText={setTermDays}
                    placeholder="15"
                  />
                </View>
                <View style={styles.halfCol}>
                  <Text style={styles.inputLabel}>Max Overdue (Days)</Text>
                  <TextInput
                    style={styles.modalInputSmall}
                    keyboardType="number-pad"
                    value={maxOverdueDays}
                    onChangeText={setMaxOverdueDays}
                    placeholder="30"
                  />
                </View>
              </View>

              <View style={styles.switchRow}>
                <View style={{ flex: 1, paddingRight: 12 }}>
                  <Text style={styles.switchTitle}>Auto Credit-Hold on Dispatch</Text>
                  <Text style={styles.switchSub}>
                    Block new truck dispatches if limit or overdue threshold is breached
                  </Text>
                </View>
                <Switch value={autoHoldEnabled} onValueChange={setAutoHoldEnabled} />
              </View>

              <TouchableOpacity
                style={[styles.submitBtn, styles.bgNavy]}
                onPress={saveCreditLimit}
                disabled={isSavingLimit}
              >
                {isSavingLimit ? (
                  <ActivityIndicator color="#FFF" />
                ) : (
                  <Text style={styles.submitBtnText}>Save Credit Controls</Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ─── Modal 3: Append-Only Party Ledger & Invoices ─── */}
      <Modal
        visible={ledgerModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setLedgerModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { maxHeight: '85%' }]}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>Party Ledger Statement</Text>
                {ledgerData && (
                  <Text style={styles.modalSubtitle}>
                    {ledgerData.retailer?.businessName || ledgerData.retailer?.name} ↔{' '}
                    {ledgerData.wholesaler?.businessName || ledgerData.wholesaler?.name}
                  </Text>
                )}
              </View>
              <TouchableOpacity onPress={() => setLedgerModalVisible(false)}>
                <Ionicons name="close-circle" size={28} color="#94a3b8" />
              </TouchableOpacity>
            </View>

            {ledgerLoading ? (
              <View style={{ paddingVertical: 40, alignItems: 'center' }}>
                <ActivityIndicator size="large" color="#1E293B" />
              </View>
            ) : ledgerData ? (
              <ScrollView showsVerticalScrollIndicator={false}>
                <View style={styles.dueContainer}>
                  <Text style={styles.dueLabel}>Current Net Exposure</Text>
                  <Text style={styles.modalDueAmount}>
                    {formatPaise(ledgerData.cachedBalancePaise)}
                  </Text>
                  <Text style={styles.fifoNote}>
                    Limit: {formatPaise(ledgerData.creditLimitPaise)} • Term:{' '}
                    {ledgerData.creditTermDays}d • Max Overdue: {ledgerData.maxOverdueDays}d
                  </Text>
                </View>

                <Text style={styles.ledgerSectionTitle}>INVOICES ({ledgerData.invoices?.length || 0})</Text>
                {(ledgerData.invoices || []).map((inv: any) => {
                  const unpaid = inv.totalPaise - inv.paidPaise;
                  return (
                    <View key={inv.id} style={styles.ledgerRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.ledgerRowTitle}>
                          {inv.status} • Due {new Date(inv.dueDate).toLocaleDateString('en-IN')}
                        </Text>
                        <Text style={styles.ledgerRowSub}>
                          Total {formatPaise(inv.totalPaise)} • Paid {formatPaise(inv.paidPaise)}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.ledgerRowAmt,
                          unpaid > 0 ? styles.textRed : styles.textGreen,
                        ]}
                      >
                        {unpaid > 0 ? `${formatPaise(unpaid)} due` : 'Settled'}
                      </Text>
                    </View>
                  );
                })}

                <Text style={[styles.ledgerSectionTitle, { marginTop: 16 }]}>
                  IMMUTABLE LEDGER ENTRIES ({ledgerData.ledgerEntries?.length || 0})
                </Text>
                {(ledgerData.ledgerEntries || []).map((entry: any) => {
                  const isDebit = entry.type === 'DEBIT_INVOICE';
                  return (
                    <View key={entry.id} style={styles.ledgerRow}>
                      <View style={{ flex: 1, paddingRight: 8 }}>
                        <Text style={styles.ledgerRowTitle}>
                          {entry.type.replace(/_/g, ' ')}
                        </Text>
                        <Text style={styles.ledgerRowSub}>
                          {entry.note || entry.paymentMode || 'System entry'}
                          {entry.referenceNo ? ` • Ref: ${entry.referenceNo}` : ''}
                        </Text>
                        <Text style={styles.ledgerRowDate}>
                          {new Date(entry.createdAt).toLocaleString('en-IN')}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.ledgerRowAmt,
                          isDebit ? styles.textRed : styles.textGreen,
                        ]}
                      >
                        {isDebit ? '+' : '-'}
                        {formatPaise(entry.amountPaise)}
                      </Text>
                    </View>
                  );
                })}
              </ScrollView>
            ) : null}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },

  // Header
  header: { padding: 16, backgroundColor: '#FFF', borderBottomWidth: 1, borderColor: '#E2E8F0' },
  headerTitle: { fontSize: 20, fontWeight: '800', color: '#0F172A' },
  headerSubtitle: { fontSize: 13, color: '#64748B', marginTop: 2 },

  // Dashboard
  dashboard: { flexDirection: 'row', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10, gap: 12 },
  card: { flex: 1, padding: 14, borderRadius: 12, borderWidth: 1 },
  cardGreen: { backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' },
  cardRed: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  cardLabel: { fontSize: 13, fontWeight: '600', color: '#475569' },
  cardAmountGreen: { fontSize: 21, fontWeight: '800', color: '#16A34A' },
  cardAmountRed: { fontSize: 21, fontWeight: '800', color: '#DC2626' },

  // Aging Buckets
  agingSection: { paddingHorizontal: 16, marginBottom: 10 },
  agingTitle: { fontSize: 11, fontWeight: '700', color: '#64748B', letterSpacing: 0.6, marginBottom: 6 },
  agingRow: { gap: 8, paddingRight: 16 },
  agingChip: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10, minWidth: 82 },
  agingChipLabel: { fontSize: 11, fontWeight: '700' },
  agingChipValue: { fontSize: 14, fontWeight: '800', marginTop: 2 },

  // Tabs
  tabContainer: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 12,
    backgroundColor: '#E2E8F0',
    borderRadius: 10,
    padding: 4,
  },
  tab: { flex: 1, paddingVertical: 10, alignItems: 'center', borderRadius: 8 },
  activeTab: { backgroundColor: '#FFF', shadowColor: '#000', elevation: 2 },
  tabText: { fontSize: 13, fontWeight: '700', color: '#64748B' },
  activeTabTextGet: { color: '#16A34A' },
  activeTabTextGive: { color: '#DC2626' },

  // List & Row Card
  listPadding: { paddingBottom: 100 },
  rowCard: {
    backgroundColor: '#FFF',
    padding: 14,
    marginHorizontal: 16,
    marginBottom: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  rowTop: { flexDirection: 'row', alignItems: 'center' },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  avatarText: { fontSize: 17, fontWeight: '800', color: '#334155' },
  info: { flex: 1, paddingRight: 8 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { fontSize: 15, fontWeight: '700', color: '#0F172A', flexShrink: 1 },
  typeBadge: { backgroundColor: '#F1F5F9', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  typeBadgeB2B: { backgroundColor: '#EFF6FF' },
  typeBadgeText: { fontSize: 10, fontWeight: '700', color: '#475569' },
  typeBadgeTextB2B: { color: '#1D4ED8' },
  date: { fontSize: 12, color: '#94A3B8', marginTop: 2 },
  amountCol: { alignItems: 'flex-end' },
  rowAmount: { fontSize: 17, fontWeight: '800' },

  // Credit Limit Utilization Bar
  limitBarWrapper: { marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  limitBarHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  limitBarLabel: { fontSize: 11, color: '#64748B', fontWeight: '600' },
  limitBarPct: { fontSize: 11, fontWeight: '700', color: '#059669' },
  limitTrack: { height: 5, backgroundColor: '#E2E8F0', borderRadius: 3, overflow: 'hidden' },
  limitFill: { height: '100%', borderRadius: 3 },

  // Row Actions
  rowActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
  },
  secondaryBtnText: { fontSize: 12, fontWeight: '600', color: '#334155' },
  payBtn: { paddingHorizontal: 16, paddingVertical: 7, borderRadius: 6 },
  bgGreen: { backgroundColor: '#16A34A' },
  bgRed: { backgroundColor: '#DC2626' },
  bgNavy: { backgroundColor: '#1E293B' },
  payBtnText: { color: '#FFF', fontSize: 12, fontWeight: '700' },
  sellerConfirmHint: { fontSize: 11, color: '#64748B', fontStyle: 'italic' },
  textGreen: { color: '#16A34A' },
  textRed: { color: '#DC2626' },

  // Empty State
  emptyContainer: { alignItems: 'center', justifyContent: 'center', paddingTop: 60, paddingHorizontal: 24 },
  emptyText: { marginTop: 12, color: '#94A3B8', fontSize: 14, fontWeight: '500', textAlign: 'center' },

  // Modals
  modalOverlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'flex-end' },
  modalContent: {
    backgroundColor: '#FFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    maxHeight: '90%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  modalTitle: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
  modalSubtitle: { fontSize: 13, color: '#64748B', marginTop: 2 },
  dueContainer: {
    backgroundColor: '#F1F5F9',
    padding: 12,
    borderRadius: 10,
    marginBottom: 16,
    alignItems: 'center',
  },
  dueLabel: { fontSize: 11, color: '#64748B', fontWeight: '700', textTransform: 'uppercase' },
  modalDueAmount: { fontSize: 22, fontWeight: '800', color: '#0F172A', marginTop: 4 },
  fifoNote: { fontSize: 11, color: '#475569', marginTop: 4, textAlign: 'center' },
  inputLabel: { fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 6 },
  modalInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    padding: 14,
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 14,
  },
  modalInputSmall: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#0F172A',
    marginBottom: 14,
  },
  modeRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  modeChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
  },
  modeChipActive: { borderColor: '#1E293B', backgroundColor: '#1E293B' },
  modeChipText: { fontSize: 12, fontWeight: '700', color: '#475569' },
  modeChipTextActive: { color: '#FFF' },
  twoColRow: { flexDirection: 'row', gap: 10 },
  halfCol: { flex: 1 },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    padding: 12,
    borderRadius: 10,
    marginBottom: 18,
  },
  switchTitle: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  switchSub: { fontSize: 11, color: '#64748B', marginTop: 2 },
  submitBtn: { paddingVertical: 15, borderRadius: 12, alignItems: 'center', marginTop: 4 },
  submitBtnText: { color: '#FFF', fontSize: 15, fontWeight: '800' },

  // Ledger Modal Rows
  ledgerSectionTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  ledgerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  ledgerRowTitle: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  ledgerRowSub: { fontSize: 12, color: '#64748B', marginTop: 2 },
  ledgerRowDate: { fontSize: 11, color: '#94A3B8', marginTop: 2 },
  ledgerRowAmt: { fontSize: 13, fontWeight: '800' },
});