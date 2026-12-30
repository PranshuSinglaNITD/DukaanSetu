import React, { useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  FlatList,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  Modal,
  TextInput,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import apiClient from '../api/client';

const ADJUSTMENTS_ENDPOINT = '/shipments/adjustments';
const MARK_DELIVERED_ENDPOINT = '/shipments/delivered';

type FilterTab = 'ALL' | 'ACTIVE' | 'DELIVERED';
type AdjustmentReason = 'SHORT_WEIGHT' | 'MOISTURE_VARIANCE' | 'TORN_SACKS' | 'GRADE_MISMATCH';

interface InvoiceSummary {
  id: string;
  totalPaise: number;
  paidPaise: number;
  dueDate: string;
  status: 'PROVISIONAL' | 'OPEN' | 'PARTIALLY_PAID' | 'PAID' | 'DISPUTED' | 'VOID' | string;
}

interface DeliveryAdjustmentItem {
  id: string;
  dispatchedWeightKg: number;
  receivedWeightKg: number;
  deductionPaise: number;
  reason: AdjustmentReason | string;
  evidenceUrl?: string | null;
  note?: string | null;
  status: 'PROPOSED' | 'APPROVED' | 'REJECTED' | string;
  createdAt: string;
}

interface BuyerOrderItem {
  id: string;
  sellerId: string;
  quantity: number;
  transportCost: number;
  status:
    | 'PENDING'
    | 'CREDIT_HOLD'
    | 'IN_TRANSIT'
    | 'WEIGHBRIDGE_CHECK'
    | 'DELIVERED'
    | 'CANCELLED'
    | string;
  driverName?: string | null;
  driverPhone?: string | null;
  vehicleNumber?: string | null;
  agreedPricePaise?: number | null;
  dispatchedWeightKg?: number | null;
  receivedWeightKg?: number | null;
  creditHoldReason?: string | null;
  qualityCertSnapshot?: {
    grade?: string;
    purityPercent?: number;
    moistureEstimatePercent?: number;
  } | null;
  lastUpdated: string;
  product?: { id: string; name: string; unit?: string; category?: string } | null;
  seller?: { id: string; name: string; businessName?: string | null; phone?: string } | null;
  invoice?: InvoiceSummary | null;
  adjustments?: DeliveryAdjustmentItem[];
}

const ADJUSTMENT_REASONS: { key: AdjustmentReason; label: string }[] = [
  { key: 'SHORT_WEIGHT', label: 'Short Weight' },
  { key: 'MOISTURE_VARIANCE', label: 'Moisture' },
  { key: 'TORN_SACKS', label: 'Torn Sacks' },
  { key: 'GRADE_MISMATCH', label: 'Grade Mismatch' },
];

const STATUS_META: Record<string, { bg: string; text: string; label: string }> = {
  PENDING: { bg: '#FEF3C7', text: '#B45309', label: 'AWAITING DISPATCH' },
  CREDIT_HOLD: { bg: '#FEE2E2', text: '#B91C1C', label: 'CREDIT HOLD' },
  IN_TRANSIT: { bg: '#DBEAFE', text: '#1D4ED8', label: 'IN TRANSIT' },
  WEIGHBRIDGE_CHECK: { bg: '#FFEDD5', text: '#C2410C', label: 'WEIGHBRIDGE CHECK' },
  DELIVERED: { bg: '#DCFCE7', text: '#15803D', label: 'DELIVERED' },
  CANCELLED: { bg: '#F1F5F9', text: '#475569', label: 'CANCELLED' },
};

const formatRupees = (val: number) =>
  `₹${Number(val || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const formatPaise = (paise?: number | null) => formatRupees((paise || 0) / 100);

export default function BuyerOrdersScreen({ navigation }: any) {
  const [orders, setOrders] = useState<BuyerOrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<FilterTab>('ALL');

  // ── Weighbridge / Quality Cut Modal State ──
  const [adjModalVisible, setAdjModalVisible] = useState(false);
  const [adjTarget, setAdjTarget] = useState<BuyerOrderItem | null>(null);
  const [adjReason, setAdjReason] = useState<AdjustmentReason>('SHORT_WEIGHT');
  const [adjReceivedWeight, setAdjReceivedWeight] = useState('');
  const [adjDeductionRupees, setAdjDeductionRupees] = useState('');
  const [adjEvidenceUrl, setAdjEvidenceUrl] = useState('');
  const [adjNote, setAdjNote] = useState('');
  const [submittingAdj, setSubmittingAdj] = useState(false);

  // ── Confirm Delivery Modal State ──
  const [deliverModalVisible, setDeliverModalVisible] = useState(false);
  const [deliverTarget, setDeliverTarget] = useState<BuyerOrderItem | null>(null);
  const [deliverWeight, setDeliverWeight] = useState('');
  const [submittingDeliver, setSubmittingDeliver] = useState(false);

  const fetchOrders = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setErrorMsg(null);
    try {
      const response = await apiClient.get('/shipments/my-orders');
      setOrders(response.data?.data ?? []);
    } catch (error: any) {
      const msg = error?.response?.data?.error || 'Could not load your purchases.';
      setErrorMsg(msg);
      console.error('Fetch Orders Error:', msg);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      // Avoid flashing full-screen spinner if orders are already loaded
      fetchOrders(orders.length > 0);
    }, [fetchOrders, orders.length])
  );

  const onRefresh = () => {
    setRefreshing(true);
    fetchOrders(true);
  };

  // ── Metrics & Filtering ──
  const metrics = useMemo(() => {
    let activeCount = 0;
    let deliveredCount = 0;
    let openPayablePaise = 0;

    for (const o of orders) {
      if (['PENDING', 'CREDIT_HOLD', 'IN_TRANSIT', 'WEIGHBRIDGE_CHECK'].includes(o.status)) {
        activeCount++;
      } else if (o.status === 'DELIVERED') {
        deliveredCount++;
      }

      if (o.invoice && ['PROVISIONAL', 'OPEN', 'PARTIALLY_PAID', 'DISPUTED'].includes(o.invoice.status)) {
        openPayablePaise += Math.max(0, o.invoice.totalPaise - o.invoice.paidPaise);
      }
    }

    return {
      total: orders.length,
      activeCount,
      deliveredCount,
      openPayablePaise,
    };
  }, [orders]);

  const filteredOrders = useMemo(() => {
    if (activeFilter === 'ALL') return orders;
    if (activeFilter === 'ACTIVE') {
      return orders.filter((o) =>
        ['PENDING', 'CREDIT_HOLD', 'IN_TRANSIT', 'WEIGHBRIDGE_CHECK'].includes(o.status)
      );
    }
    return orders.filter((o) => o.status === 'DELIVERED');
  }, [orders, activeFilter]);

  // ── Open Weighbridge Cut Modal ──
  const openAdjustmentModal = (order: BuyerOrderItem) => {
    const dispatched = order.dispatchedWeightKg ?? order.quantity;
    setAdjTarget(order);
    setAdjReason('SHORT_WEIGHT');
    setAdjReceivedWeight(String(order.receivedWeightKg ?? dispatched));
    setAdjDeductionRupees('');
    setAdjEvidenceUrl('');
    setAdjNote('');
    setAdjModalVisible(true);
  };

  // Auto-suggest pro-rata deduction when weight is lower than dispatched weight
  const handleReceivedWeightChange = (val: string) => {
    setAdjReceivedWeight(val);
    if (!adjTarget || adjReason !== 'SHORT_WEIGHT') return;

    const dispatched = adjTarget.dispatchedWeightKg ?? adjTarget.quantity;
    const recv = parseFloat(val);
    const goodsPaise = adjTarget.agreedPricePaise ?? adjTarget.invoice?.totalPaise ?? 0;

    if (Number.isFinite(recv) && recv >= 0 && recv < dispatched && dispatched > 0 && goodsPaise > 0) {
      const shortfallRatio = (dispatched - recv) / dispatched;
      const suggestedRupees = ((goodsPaise / 100) * shortfallRatio).toFixed(2);
      setAdjDeductionRupees(suggestedRupees);
    }
  };

  const handleSubmitAdjustment = async () => {
    if (!adjTarget) return;

    const recvWeight = Number(adjReceivedWeight);
    const deductionRupees = Number(adjDeductionRupees);
    const deductionPaise = Math.round(deductionRupees * 100);

    if (!Number.isFinite(recvWeight) || recvWeight < 0) {
      return Alert.alert('Invalid Weight', 'Enter a valid received weight (0 or greater).');
    }
    if (!Number.isFinite(deductionRupees) || deductionPaise <= 0) {
      return Alert.alert('Invalid Deduction', 'Enter a requested deduction greater than ₹0.');
    }

    if (adjTarget.invoice) {
      const maxDeductiblePaise = Math.max(0, adjTarget.invoice.totalPaise - adjTarget.invoice.paidPaise);
      if (deductionPaise > maxDeductiblePaise) {
        return Alert.alert(
          'Deduction Too High',
          `Maximum deductible amount is ${formatPaise(maxDeductiblePaise)}.`
        );
      }
    }

    setSubmittingAdj(true);
    try {
      const res = await apiClient.post(ADJUSTMENTS_ENDPOINT, {
        shipmentId: adjTarget.id,
        receivedWeightKg: recvWeight,
        deductionPaise,
        reason: adjReason,
        evidenceUrl: adjEvidenceUrl.trim() || undefined,
        note: adjNote.trim() || undefined,
      });

      setAdjModalVisible(false);
      Alert.alert(
        'Weighbridge Cut Logged',
        res.data?.message ||
          'Adjustment sent to the seller. Once approved or rejected, you can finalize delivery.'
      );
      fetchOrders(true);
    } catch (error: any) {
      Alert.alert(
        'Submission Failed',
        error?.response?.data?.error || 'Could not log delivery adjustment.'
      );
    } finally {
      setSubmittingAdj(false);
    }
  };

  // ── Open Confirm Delivery Modal ──
  const openDeliverModal = (order: BuyerOrderItem) => {
    const defaultWeight = order.receivedWeightKg ?? order.dispatchedWeightKg ?? order.quantity;
    setDeliverTarget(order);
    setDeliverWeight(String(defaultWeight));
    setDeliverModalVisible(true);
  };

  const handleConfirmDelivery = async () => {
    if (!deliverTarget) return;

    const finalWeight = Number(deliverWeight);
    if (!Number.isFinite(finalWeight) || finalWeight <= 0) {
      return Alert.alert('Invalid Weight', 'Enter the final received weight (> 0).');
    }

    setSubmittingDeliver(true);
    try {
      const res = await apiClient.post(MARK_DELIVERED_ENDPOINT, {
        shipmentId: deliverTarget.id,
        receivedWeightKg: finalWeight,
      });

      setDeliverModalVisible(false);
      Alert.alert(
        'Delivery Confirmed',
        res.data?.message || 'Delivery recorded and invoice finalized in your Khata.',
        [
          { text: 'Later', style: 'cancel', onPress: () => fetchOrders(true) },
          {
            text: 'Leave Review',
            onPress: () =>
              navigation.replace('ReviewForm', {
                revieweeId: deliverTarget.sellerId,
                revieweeName:
                  deliverTarget.seller?.businessName ||
                  deliverTarget.seller?.name ||
                  'the Seller',
                shipmentId: deliverTarget.id,
                productName: deliverTarget.product?.name,
                roleContext: 'BUYER_TO_SELLER',
              }),
          },
        ]
      );
    } catch (error: any) {
      Alert.alert(
        'Could Not Confirm Delivery',
        error?.response?.data?.error || 'Failed to mark order as delivered.'
      );
    } finally {
      setSubmittingDeliver(false);
    }
  };

  // ── Render Order Card ──
  const renderOrder = ({ item: order }: { item: BuyerOrderItem }) => {
    const unit = order.product?.unit || 'KG';
    const sellerName = order.seller?.businessName || order.seller?.name || 'Seller';
    const meta = STATUS_META[order.status] || {
      bg: '#F1F5F9',
      text: '#334155',
      label: order.status,
    };

    const invoice = order.invoice;
    const unpaidPaise = invoice ? Math.max(0, invoice.totalPaise - invoice.paidPaise) : 0;
    const estTotalPaise =
      (order.agreedPricePaise || 0) + Math.round((order.transportCost || 0) * 100);

    const isOverdue =
      invoice &&
      ['OPEN', 'PARTIALLY_PAID'].includes(invoice.status) &&
      new Date(invoice.dueDate).getTime() < Date.now();

    const pendingAdjustments = (order.adjustments || []).filter((a) => a.status === 'PROPOSED');
    const resolvedAdjustments = (order.adjustments || []).filter((a) => a.status !== 'PROPOSED');
    const canInspectOrDeliver =
      order.status === 'IN_TRANSIT' || order.status === 'WEIGHBRIDGE_CHECK';
    const hasPendingAdjustment = pendingAdjustments.length > 0;

    return (
      <View style={styles.card}>
        {/* Header Row */}
        <View style={styles.cardHeader}>
          <Text style={styles.productName} numberOfLines={1}>
            {order.product?.name || 'Product Lot'} ({order.quantity} {unit})
          </Text>
          <View style={[styles.badge, { backgroundColor: meta.bg }]}>
            <Text style={[styles.badgeText, { color: meta.text }]}>{meta.label}</Text>
          </View>
        </View>

        <Text style={styles.sellerText} numberOfLines={1}>
          Supplier: <Text style={styles.sellerBold}>{sellerName}</Text>
          {order.seller?.phone ? ` • ${order.seller.phone}` : ''}
        </Text>

        {/* Frozen AI Quality Certificate Snapshot */}
        {order.qualityCertSnapshot?.grade && (
          <View style={styles.certPill}>
            <Ionicons name="shield-checkmark-outline" size={13} color="#15803D" />
            <Text style={styles.certText}>
              Dispatch Cert: {order.qualityCertSnapshot.grade}
              {order.qualityCertSnapshot.moistureEstimatePercent !== undefined
                ? ` • ${order.qualityCertSnapshot.moistureEstimatePercent}% moisture`
                : ''}
            </Text>
          </View>
        )}

        {/* Real B2B Invoice / Khata Box */}
        <View style={styles.financeRow}>
          <View style={styles.financeCol}>
            <Text style={styles.financeLabel}>Khata Invoice</Text>
            {invoice ? (
              <>
                <Text
                  style={[
                    styles.invoiceStatusText,
                    invoice.status === 'PAID'
                      ? styles.textGreen
                      : invoice.status === 'DISPUTED' || isOverdue
                        ? styles.textRed
                        : styles.textAmber,
                  ]}
                >
                  {invoice.status.replace(/_/g, ' ')}
                  {isOverdue ? ' (OVERDUE)' : ''}
                </Text>
                <Text style={styles.dueDateText}>
                  Due {new Date(invoice.dueDate).toLocaleDateString('en-IN')}
                </Text>
              </>
            ) : (
              <Text style={styles.unbilledText}>Billed on dispatch</Text>
            )}
          </View>

          <View style={styles.financeColRight}>
            <Text style={styles.financeLabel}>
              {invoice ? (unpaidPaise > 0 ? 'Balance Due' : 'Invoice Total') : 'Order Value'}
            </Text>
            <Text
              style={[
                styles.financeAmount,
                invoice && unpaidPaise > 0 ? styles.textRed : styles.textDark,
              ]}
            >
              {invoice
                ? formatPaise(unpaidPaise > 0 ? unpaidPaise : invoice.totalPaise)
                : formatPaise(estTotalPaise)}
            </Text>
            {invoice && invoice.paidPaise > 0 && unpaidPaise > 0 && (
              <Text style={styles.paidSubText}>Paid {formatPaise(invoice.paidPaise)}</Text>
            )}
          </View>
        </View>

        {/* Transport / Weighbridge Info */}
        <View style={styles.transportBox}>
          <Text style={styles.transportText}>
            Freight: {formatRupees(order.transportCost || 0)}
            {order.dispatchedWeightKg ? ` • Out: ${order.dispatchedWeightKg} kg` : ''}
            {order.receivedWeightKg ? ` • In: ${order.receivedWeightKg} kg` : ''}
          </Text>
          {(order.driverName || order.vehicleNumber) && (
            <Text style={styles.driverSub}>
              {order.driverName || 'Driver assigned'}
              {order.vehicleNumber ? ` • ${order.vehicleNumber}` : ''}
              {order.driverPhone ? ` • ${order.driverPhone}` : ''}
            </Text>
          )}
        </View>

        {/* Credit Hold Notice */}
        {order.status === 'CREDIT_HOLD' && (
          <View style={styles.holdBox}>
            <View style={styles.holdHeader}>
              <Ionicons name="hand-left-outline" size={16} color="#B91C1C" />
              <Text style={styles.holdTitle}>Dispatch Paused (Credit Hold)</Text>
            </View>
            <Text style={styles.holdReason}>
              {order.creditHoldReason ||
                'Your credit limit or overdue threshold was reached. Settle open invoices or contact the wholesaler.'}
            </Text>
          </View>
        )}

        {/* Pending Adjustment Banner */}
        {pendingAdjustments.map((adj) => (
          <View key={adj.id} style={styles.adjPendingBox}>
            <Text style={styles.adjPendingTitle}>
              Weighbridge Claim Pending Seller Review ({adj.reason.replace(/_/g, ' ')})
            </Text>
            <Text style={styles.adjPendingSub}>
              Reported {adj.receivedWeightKg} kg (out: {adj.dispatchedWeightKg} kg) • Requested
              cut: {formatPaise(adj.deductionPaise)}
            </Text>
          </View>
        ))}

        {/* Resolved Adjustment Note */}
        {resolvedAdjustments.length > 0 && !hasPendingAdjustment && (
          <Text style={styles.resolvedAdjText}>
            Weighbridge adjustment {resolvedAdjustments[0].status.toLowerCase()} (
            {resolvedAdjustments[0].reason.replace(/_/g, ' ')},{' '}
            {formatPaise(resolvedAdjustments[0].deductionPaise)})
          </Text>
        )}

        {/* Action Footer */}
        {order.status === 'PENDING' && (
          <Text style={styles.waitingText}>Waiting for seller to run credit check and dispatch...</Text>
        )}

        {canInspectOrDeliver && (
          <View style={styles.actionStack}>
            <TouchableOpacity
              style={styles.trackBtn}
              onPress={() =>
                navigation.navigate('LiveTracking', {
                  shipmentId: order.id,
                  driverName: order.driverName,
                  driverPhone: order.driverPhone,
                  vehicleNumber: order.vehicleNumber,
                  sellerId: order.sellerId,
                  sellerName: sellerName,
                  dispatchedWeightKg: order.dispatchedWeightKg,
                  productName: order.product?.name,
                })
              }
            >
              <Ionicons name="location-outline" size={16} color="#1D4ED8" style={{ marginRight: 6 }} />
              <Text style={styles.trackBtnText}>Track Live Truck</Text>
            </TouchableOpacity>

            <View style={styles.actionRow}>
              <TouchableOpacity
                style={styles.cutBtn}
                onPress={() => openAdjustmentModal(order)}
              >
                <Ionicons name="scale-outline" size={15} color="#C2410C" style={{ marginRight: 5 }} />
                <Text style={styles.cutBtnText}>Log Weight Cut</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.deliverBtn, hasPendingAdjustment && styles.btnDisabled]}
                disabled={hasPendingAdjustment}
                onPress={() => openDeliverModal(order)}
              >
                <Ionicons name="checkmark-circle-outline" size={16} color="#FFF" style={{ marginRight: 5 }} />
                <Text style={styles.btnTextWhite}>
                  {hasPendingAdjustment ? 'Claim Pending' : 'Confirm Delivery'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {order.status === 'DELIVERED' && (
          <View style={styles.deliveredFooter}>
            <Ionicons name="checkmark-circle" size={16} color="#15803D" />
            <View style={styles.deliveredFooterContent}>
              <Text style={styles.deliveredFooterText}>
                Delivery confirmed • Invoice finalized in Khata
              </Text>
              <TouchableOpacity
                style={styles.reviewBtn}
                onPress={() =>
                  navigation.navigate('ReviewForm', {
                    revieweeId: order.sellerId,
                    revieweeName: sellerName,
                    shipmentId: order.id,
                    productName: order.product?.name,
                    roleContext: 'BUYER_TO_SELLER',
                  })
                }
              >
                <Ionicons name="star-outline" size={15} color="#FFF" />
                <Text style={styles.reviewBtnText}>Review Seller</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.iconBtn}
          onPress={() => {
            if (navigation.canGoBack()) navigation.goBack();
            else navigation.navigate('Landing');
          }}
        >
          <Ionicons name="arrow-back" size={24} color="#0F172A" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>My Purchases</Text>
        <TouchableOpacity onPress={onRefresh} style={styles.iconBtn}>
          <Ionicons name="refresh-outline" size={22} color="#475569" />
        </TouchableOpacity>
      </View>

      {/* Summary Strip */}
      <View style={styles.summaryRow}>
        <View style={styles.summaryCard}>
          <Text style={styles.summaryLabel}>Active Orders</Text>
          <Text style={[styles.summaryValue, styles.textBlue]}>{metrics.activeCount}</Text>
        </View>
        <View style={styles.summaryCard}>
          <Text style={styles.summaryLabel}>Delivered</Text>
          <Text style={[styles.summaryValue, styles.textGreen]}>{metrics.deliveredCount}</Text>
        </View>
        <View style={styles.summaryCard}>
          <Text style={styles.summaryLabel}>Open Payables</Text>
          <Text style={[styles.summaryValue, metrics.openPayablePaise > 0 && styles.textRed]} numberOfLines={1}>
            {formatPaise(metrics.openPayablePaise)}
          </Text>
        </View>
      </View>

      {/* Filter Tabs */}
      <View style={styles.filterRow}>
        {(
          [
            { key: 'ALL', label: `All (${metrics.total})` },
            { key: 'ACTIVE', label: `Active (${metrics.activeCount})` },
            { key: 'DELIVERED', label: `Delivered (${metrics.deliveredCount})` },
          ] as { key: FilterTab; label: string }[]
        ).map((tab) => {
          const active = activeFilter === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={[styles.filterChip, active && styles.filterChipActive]}
              onPress={() => setActiveFilter(tab.key)}
            >
              <Text style={[styles.filterText, active && styles.filterTextActive]}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Error Banner */}
      {errorMsg && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{errorMsg}</Text>
          <TouchableOpacity onPress={() => fetchOrders(false)}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Orders List */}
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#16A34A" />
        </View>
      ) : (
        <FlatList
          data={filteredOrders}
          keyExtractor={(item) => item.id}
          renderItem={renderOrder}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <Ionicons name="bag-handle-outline" size={48} color="#CBD5E1" />
              <Text style={styles.emptyText}>
                {activeFilter === 'ALL'
                  ? 'You have no purchases yet.'
                  : 'No orders in this category.'}
              </Text>
            </View>
          }
        />
      )}

      {/* ─── Modal 1: Log Weighbridge / Quality Adjustment ─── */}
      <Modal
        visible={adjModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setAdjModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalContent}>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={styles.modalTitle}>Log Weighbridge / Quality Cut</Text>
                  <Text style={styles.modalSub}>
                    {adjTarget?.product?.name} • Dispatched:{' '}
                    {adjTarget?.dispatchedWeightKg ?? adjTarget?.quantity} kg
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setAdjModalVisible(false)}>
                  <Ionicons name="close-circle" size={28} color="#94A3B8" />
                </TouchableOpacity>
              </View>

              <Text style={styles.inputLabel}>Dispute Reason</Text>
              <View style={styles.reasonGrid}>
                {ADJUSTMENT_REASONS.map((r) => {
                  const selected = adjReason === r.key;
                  return (
                    <TouchableOpacity
                      key={r.key}
                      style={[styles.reasonChip, selected && styles.reasonChipActive]}
                      onPress={() => setAdjReason(r.key)}
                    >
                      <Text style={[styles.reasonChipText, selected && styles.reasonChipTextActive]}>
                        {r.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <View style={styles.twoColRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>Received Weight (KG)</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="decimal-pad"
                    value={adjReceivedWeight}
                    onChangeText={handleReceivedWeightChange}
                    placeholder="e.g. 580"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>Requested Cut (₹)</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="decimal-pad"
                    value={adjDeductionRupees}
                    onChangeText={setAdjDeductionRupees}
                    placeholder="e.g. 500"
                  />
                </View>
              </View>

              <Text style={styles.inputLabel}>Weighbridge Slip / Photo URL (Optional)</Text>
              <TextInput
                style={styles.input}
                value={adjEvidenceUrl}
                onChangeText={setAdjEvidenceUrl}
                placeholder="https://..."
                autoCapitalize="none"
              />

              <Text style={styles.inputLabel}>Inspection Note</Text>
              <TextInput
                style={[styles.input, { minHeight: 68, textAlignVertical: 'top' }]}
                multiline
                value={adjNote}
                onChangeText={setAdjNote}
                placeholder="e.g. Weighbridge slip shows 580kg instead of 600kg, 2 sacks damp"
                placeholderTextColor="#94A3B8"
              />

              <TouchableOpacity
                style={[styles.submitCutBtn, submittingAdj && styles.btnDisabled]}
                onPress={handleSubmitAdjustment}
                disabled={submittingAdj}
              >
                {submittingAdj ? (
                  <ActivityIndicator color="#FFF" />
                ) : (
                  <Text style={styles.btnTextWhite}>Submit Claim for Seller Review</Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ─── Modal 2: Confirm Final Delivery ─── */}
      <Modal
        visible={deliverModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setDeliverModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text style={styles.modalTitle}>Confirm Delivery</Text>
                <Text style={styles.modalSub}>
                  {deliverTarget?.product?.name} from{' '}
                  {deliverTarget?.seller?.businessName || deliverTarget?.seller?.name}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setDeliverModalVisible(false)}>
                <Ionicons name="close-circle" size={28} color="#94A3B8" />
              </TouchableOpacity>
            </View>

            <View style={styles.confirmBox}>
              <Text style={styles.confirmBoxText}>
                Confirming delivery moves the provisional invoice to OPEN in your B2B Khata so
                manual cash/UPI settlements can be recorded against it.
              </Text>
            </View>

            <Text style={styles.inputLabel}>Final Received Weight (KG)</Text>
            <TextInput
              style={styles.input}
              keyboardType="decimal-pad"
              value={deliverWeight}
              onChangeText={setDeliverWeight}
              placeholder="Enter received weight in KG"
            />

            <TouchableOpacity
              style={[styles.confirmDeliverBtn, submittingDeliver && styles.btnDisabled]}
              onPress={handleConfirmDelivery}
              disabled={submittingDeliver}
            >
              {submittingDeliver ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Text style={styles.btnTextWhite}>Confirm Receipt &amp; Finalize Invoice</Text>
              )}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderColor: '#E2E8F0',
  },
  iconBtn: { width: 40, height: 40, justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontSize: 18, fontWeight: '800', color: '#0F172A' },

  summaryRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 6,
  },
  summaryCard: {
    flex: 1,
    backgroundColor: '#FFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 10,
    paddingHorizontal: 10,
  },
  summaryLabel: { fontSize: 10, fontWeight: '700', color: '#64748B', textTransform: 'uppercase' },
  summaryValue: { fontSize: 16, fontWeight: '800', color: '#0F172A', marginTop: 2 },

  filterRow: { flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 8, gap: 8 },
  filterChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#E2E8F0',
  },
  filterChipActive: { backgroundColor: '#0F172A' },
  filterText: { fontSize: 12, fontWeight: '700', color: '#475569' },
  filterTextActive: { color: '#FFF' },

  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FEF2F2',
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  errorText: { fontSize: 13, color: '#B91C1C', flex: 1, marginRight: 12 },
  retryText: { fontSize: 13, fontWeight: '800', color: '#B91C1C' },

  listContent: { padding: 16, paddingBottom: 40 },
  card: {
    backgroundColor: '#FFF',
    padding: 15,
    borderRadius: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  productName: { fontSize: 15, fontWeight: '800', color: '#0F172A', flex: 1, marginRight: 8 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  badgeText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.3 },

  sellerText: { fontSize: 13, color: '#64748B', marginBottom: 8 },
  sellerBold: { fontWeight: '700', color: '#334155' },

  certPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    marginBottom: 10,
  },
  certText: { fontSize: 11, fontWeight: '700', color: '#166534' },

  financeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 10,
  },
  financeCol: { flex: 1, paddingRight: 8 },
  financeColRight: { alignItems: 'flex-end' },
  financeLabel: { fontSize: 10, fontWeight: '700', color: '#64748B', textTransform: 'uppercase' },
  invoiceStatusText: { fontSize: 13, fontWeight: '800', marginTop: 3 },
  dueDateText: { fontSize: 11, color: '#64748B', marginTop: 2 },
  unbilledText: { fontSize: 12, fontWeight: '600', color: '#64748B', marginTop: 3 },
  financeAmount: { fontSize: 16, fontWeight: '800', marginTop: 3 },
  paidSubText: { fontSize: 11, color: '#15803D', fontWeight: '600', marginTop: 2 },

  transportBox: {
    backgroundColor: '#F8FAFC',
    padding: 10,
    borderRadius: 8,
    marginBottom: 10,
  },
  transportText: { fontSize: 12, fontWeight: '700', color: '#334155' },
  driverSub: { fontSize: 11, color: '#64748B', marginTop: 3 },

  holdBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    padding: 11,
    marginBottom: 10,
  },
  holdHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  holdTitle: { fontSize: 13, fontWeight: '800', color: '#B91C1C' },
  holdReason: { fontSize: 12, color: '#7F1D1D', lineHeight: 17 },

  adjPendingBox: {
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FED7AA',
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
  },
  adjPendingTitle: { fontSize: 12, fontWeight: '800', color: '#C2410C' },
  adjPendingSub: { fontSize: 12, color: '#9A3412', marginTop: 3 },
  resolvedAdjText: { fontSize: 11, color: '#64748B', fontWeight: '600', marginBottom: 8 },

  waitingText: { color: '#B45309', fontStyle: 'italic', textAlign: 'center', fontSize: 12, marginTop: 4 },

  actionStack: { gap: 8 },
  trackBtn: {
    flexDirection: 'row',
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingVertical: 11,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  trackBtnText: { color: '#1D4ED8', fontWeight: '800', fontSize: 13 },
  actionRow: { flexDirection: 'row', gap: 8 },
  cutBtn: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FDBA74',
    paddingVertical: 11,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cutBtnText: { color: '#C2410C', fontWeight: '800', fontSize: 12 },
  deliverBtn: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: '#16A34A',
    paddingVertical: 11,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  btnTextWhite: { color: '#FFF', fontWeight: '800', fontSize: 13 },
  btnDisabled: { opacity: 0.55 },

  deliveredFooter: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 10,
    gap: 8,
  },
  deliveredFooterContent: { flex: 1, gap: 8 },
  deliveredFooterText: { fontSize: 12, fontWeight: '700', color: '#15803D' },
  reviewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#0F172A',
    borderRadius: 8,
    paddingVertical: 9,
  },
  reviewBtnText: { color: '#FFF', fontSize: 12, fontWeight: '800' },

  textGreen: { color: '#15803D' },
  textRed: { color: '#DC2626' },
  textAmber: { color: '#D97706' },
  textBlue: { color: '#1D4ED8' },
  textDark: { color: '#0F172A' },

  emptyCard: { padding: 40, alignItems: 'center', justifyContent: 'center', marginTop: 40 },
  emptyText: { color: '#94A3B8', fontSize: 15, marginTop: 12, textAlign: 'center' },

  // Modals
  modalOverlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'flex-end' },
  modalContent: {
    backgroundColor: '#FFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    maxHeight: '88%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  modalTitle: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
  modalSub: { fontSize: 12, color: '#64748B', marginTop: 2 },
  reasonGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  reasonChip: {
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  reasonChipActive: { borderColor: '#C2410C', backgroundColor: '#FFF7ED' },
  reasonChipText: { fontSize: 12, fontWeight: '700', color: '#475569' },
  reasonChipTextActive: { color: '#C2410C' },
  twoColRow: { flexDirection: 'row', gap: 10 },
  inputLabel: { fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 6 },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 14,
    color: '#0F172A',
    marginBottom: 12,
  },
  submitCutBtn: {
    backgroundColor: '#EA580C',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  confirmBox: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
  },
  confirmBoxText: { fontSize: 12, color: '#166534', lineHeight: 18 },
  confirmDeliverBtn: {
    backgroundColor: '#16A34A',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 4,
  },
});