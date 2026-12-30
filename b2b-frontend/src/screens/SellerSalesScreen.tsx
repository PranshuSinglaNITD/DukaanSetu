import React, { useState, useEffect, useCallback, useMemo } from 'react';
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
import apiClient from '../api/client';

// Verify these match the paths mounted in your shipments.routes.js
const SHIPMENT_DISPATCH_ENDPOINT = '/shipments/setup';
const SHIPMENT_OVERRIDE_ENDPOINT = '/shipments/override-dispatch';
const ADJUSTMENT_REVIEW_ENDPOINT = '/shipments/adjustments/review';

type FilterTab = 'ALL' | 'ACTION' | 'IN_TRANSIT' | 'DELIVERED';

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
  reason: string;
  evidenceUrl?: string | null;
  note?: string | null;
  status: 'PROPOSED' | 'APPROVED' | 'REJECTED' | string;
  createdAt: string;
}

interface GateDetails {
  currentBalancePaise?: number;
  projectedExposurePaise?: number;
  creditLimitPaise?: number;
  overdueDays?: number;
  maxOverdueDays?: number;
  holdReason?: string;
}

interface ShipmentItem {
  id: string;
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
    moistureEstimatePercent?: number;
  } | null;
  lastUpdated: string;
  product?: { id: string; name: string; unit?: string; category?: string } | null;
  buyer?: { id: string; name: string; phone?: string; businessName?: string | null } | null;
  invoice?: InvoiceSummary | null;
  adjustments?: DeliveryAdjustmentItem[];
}

const formatRupees = (val: number) =>
  `₹${Number(val || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const formatPaise = (paise?: number | null) => formatRupees((paise || 0) / 100);

const STATUS_META: Record<string, { bg: string; text: string; label: string }> = {
  PENDING: { bg: '#FEF3C7', text: '#B45309', label: 'PENDING DISPATCH' },
  CREDIT_HOLD: { bg: '#FEE2E2', text: '#B91C1C', label: 'CREDIT HOLD' },
  IN_TRANSIT: { bg: '#DBEAFE', text: '#1D4ED8', label: 'IN TRANSIT' },
  WEIGHBRIDGE_CHECK: { bg: '#FFEDD5', text: '#C2410C', label: 'WEIGHBRIDGE CHECK' },
  DELIVERED: { bg: '#DCFCE7', text: '#15803D', label: 'DELIVERED' },
  CANCELLED: { bg: '#F1F5F9', text: '#475569', label: 'CANCELLED' },
};

export default function SellerSalesScreen({ navigation }: any) {
  const [shipments, setShipments] = useState<ShipmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<FilterTab>('ALL');
  const [reviewingAdjId, setReviewingAdjId] = useState<string | null>(null);

  // ── Dispatch Modal State (for PENDING shipments) ──
  const [dispatchModalVisible, setDispatchModalVisible] = useState(false);
  const [activeShipment, setActiveShipment] = useState<ShipmentItem | null>(null);
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [transportCost, setTransportCost] = useState('0');
  const [dispatchedWeightKg, setDispatchedWeightKg] = useState('');
  const [submittingDispatch, setSubmittingDispatch] = useState(false);

  // ── Credit Hold Override Modal State ──
  const [overrideModalVisible, setOverrideModalVisible] = useState(false);
  const [overrideTarget, setOverrideTarget] = useState<ShipmentItem | null>(null);
  const [overrideGateDetails, setOverrideGateDetails] = useState<GateDetails | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [submittingOverride, setSubmittingOverride] = useState(false);

  const fetchSales = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setErrorMsg(null);
    try {
      const response = await apiClient.get('/shipments/my-sales');
      setShipments(response.data?.data ?? []);
    } catch (error: any) {
      const msg = error?.response?.data?.error || 'Failed to fetch sales & dispatches.';
      setErrorMsg(msg);
      console.error('Sales Error:', msg);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchSales(false);
    const unsubscribe = navigation.addListener('focus', () => {
      fetchSales(true);
    });
    return unsubscribe;
  }, [navigation, fetchSales]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchSales(true);
  };

  // ── Summary Metrics & Filtering ──
  const metrics = useMemo(() => {
    let actionCount = 0;
    let inTransitCount = 0;
    let deliveredCount = 0;
    let openReceivablePaise = 0;

    for (const s of shipments) {
      const hasPendingAdj = (s.adjustments || []).some((a) => a.status === 'PROPOSED');
      if (
        s.status === 'PENDING' ||
        s.status === 'CREDIT_HOLD' ||
        s.status === 'WEIGHBRIDGE_CHECK' ||
        hasPendingAdj
      ) {
        actionCount++;
      }
      if (s.status === 'IN_TRANSIT') inTransitCount++;
      if (s.status === 'DELIVERED') deliveredCount++;
      if (s.invoice && ['PROVISIONAL', 'OPEN', 'PARTIALLY_PAID', 'DISPUTED'].includes(s.invoice.status)) {
        openReceivablePaise += Math.max(0, s.invoice.totalPaise - s.invoice.paidPaise);
      }
    }

    return {
      total: shipments.length,
      actionCount,
      inTransitCount,
      deliveredCount,
      openReceivablePaise,
    };
  }, [shipments]);

  const filteredShipments = useMemo(() => {
    if (activeFilter === 'ALL') return shipments;
    if (activeFilter === 'ACTION') {
      return shipments.filter(
        (s) =>
          s.status === 'PENDING' ||
          s.status === 'CREDIT_HOLD' ||
          s.status === 'WEIGHBRIDGE_CHECK' ||
          (s.adjustments || []).some((a) => a.status === 'PROPOSED')
      );
    }
    return shipments.filter((s) => s.status === activeFilter);
  }, [shipments, activeFilter]);

  // ── Open Dispatch Modal ──
  const openDispatchModal = (shipment: ShipmentItem) => {
    setActiveShipment(shipment);
    setDriverName(shipment.driverName || '');
    setDriverPhone(shipment.driverPhone || '');
    setVehicleNumber(shipment.vehicleNumber || '');
    setTransportCost(String(shipment.transportCost ?? 0));
    setDispatchedWeightKg(String(shipment.dispatchedWeightKg ?? shipment.quantity));
    setDispatchModalVisible(true);
  };

  // ── Execute Credit-Gated Dispatch ──
  const handleDispatchSubmit = async () => {
    if (!activeShipment) return;

    const costNum = Number(transportCost || '0');
    const weightNum = Number(dispatchedWeightKg || activeShipment.quantity);

    if (!Number.isFinite(costNum) || costNum < 0) {
      return Alert.alert('Invalid Freight', 'Transport cost must be 0 or greater.');
    }
    if (!Number.isFinite(weightNum) || weightNum <= 0) {
      return Alert.alert('Invalid Weight', 'Dispatched weight must be greater than 0.');
    }

    setSubmittingDispatch(true);
    try {
      const res = await apiClient.post(SHIPMENT_DISPATCH_ENDPOINT, {
        shipmentId: activeShipment.id,
        transportCost: costNum,
        dispatchedWeightKg: weightNum,
        driverName: driverName.trim() || undefined,
        driverPhone: driverPhone.trim() || undefined,
        vehicleNumber: vehicleNumber.trim().toUpperCase() || undefined,
      });

      setDispatchModalVisible(false);
      Alert.alert(
        'Truck Dispatched',
        res.data?.message || 'Provisional invoice posted to Khata and stock deducted.'
      );
      fetchSales(true);
    } catch (error: any) {
      const status = error?.response?.status;
      const data = error?.response?.data;

      if (status === 409 && data?.status === 'CREDIT_HOLD') {
        // Blocked by Serializable Credit-Hold Gate -> surface exact risk details + override option
        setDispatchModalVisible(false);
        setOverrideTarget({
          ...activeShipment,
          status: 'CREDIT_HOLD',
          creditHoldReason: data?.gateDetails?.holdReason || data?.error,
        });
        setOverrideGateDetails(data?.gateDetails || { holdReason: data?.error });
        setOverrideReason('');
        setOverrideModalVisible(true);
        fetchSales(true);
      } else {
        Alert.alert('Dispatch Failed', data?.error || 'Could not dispatch shipment.');
      }
    } finally {
      setSubmittingDispatch(false);
    }
  };

  // ── Open Override Modal for Already-Held Shipment ──
  const openOverrideModal = (shipment: ShipmentItem) => {
    setOverrideTarget(shipment);
    setOverrideGateDetails({
      holdReason: shipment.creditHoldReason || 'Credit limit or overdue threshold exceeded.',
    });
    setOverrideReason('');
    setOverrideModalVisible(true);
  };

  // ── Submit Audited Credit Hold Override ──
  const handleOverrideSubmit = async () => {
    if (!overrideTarget) return;
    if (overrideReason.trim().length < 5) {
      return Alert.alert(
        'Reason Required',
        'Enter an audit reason (minimum 5 characters) explaining why you are approving this override.'
      );
    }

    setSubmittingOverride(true);
    try {
      const res = await apiClient.post(SHIPMENT_OVERRIDE_ENDPOINT, {
        shipmentId: overrideTarget.id,
        reason: overrideReason.trim(),
        transportCost: overrideTarget.transportCost ?? 0,
        dispatchedWeightKg: overrideTarget.dispatchedWeightKg ?? overrideTarget.quantity,
        driverName: overrideTarget.driverName || undefined,
        driverPhone: overrideTarget.driverPhone || undefined,
        vehicleNumber: overrideTarget.vehicleNumber || undefined,
      });

      setOverrideModalVisible(false);
      Alert.alert(
        'Override Approved & Dispatched',
        res.data?.message || 'Credit override logged and truck dispatched.'
      );
      fetchSales(true);
    } catch (error: any) {
      Alert.alert(
        'Override Failed',
        error?.response?.data?.error || 'Could not override credit hold.'
      );
    } finally {
      setSubmittingOverride(false);
    }
  };

  // ── Approve / Reject Buyer Weighbridge Adjustment ──
  const confirmReviewAdjustment = (
    adj: DeliveryAdjustmentItem,
    decision: 'APPROVED' | 'REJECTED'
  ) => {
    const title = decision === 'APPROVED' ? 'Approve Weight/Quality Cut?' : 'Reject Claim?';
    const body =
      decision === 'APPROVED'
        ? `Approve ${formatPaise(adj.deductionPaise)} deduction (${adj.reason.replace(/_/g, ' ')})? This posts an immutable CREDIT_ADJUSTMENT to Khata and reduces the invoice.`
        : 'Reject this weighbridge claim? The invoice will return to its full balance.';

    Alert.alert(title, body, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: decision === 'APPROVED' ? 'Approve Cut' : 'Reject Claim',
        style: decision === 'REJECTED' ? 'destructive' : 'default',
        onPress: () => handleReviewAdjustment(adj.id, decision),
      },
    ]);
  };

  const handleReviewAdjustment = async (
    adjustmentId: string,
    decision: 'APPROVED' | 'REJECTED'
  ) => {
    setReviewingAdjId(adjustmentId);
    try {
      const res = await apiClient.patch(ADJUSTMENT_REVIEW_ENDPOINT, {
        adjustmentId,
        decision,
      });
      Alert.alert('Ledger Updated', res.data?.message || `Adjustment ${decision.toLowerCase()}.`);
      fetchSales(true);
    } catch (error: any) {
      Alert.alert(
        'Review Failed',
        error?.response?.data?.error || 'Failed to process adjustment review.'
      );
    } finally {
      setReviewingAdjId(null);
    }
  };

  // ── Render Shipment Card ──
  const renderShipment = ({ item: shipment }: { item: ShipmentItem }) => {
    const unit = shipment.product?.unit || 'KG';
    const buyerName = shipment.buyer?.businessName || shipment.buyer?.name || 'Buyer';
    const meta = STATUS_META[shipment.status] || {
      bg: '#F1F5F9',
      text: '#334155',
      label: shipment.status,
    };

    const invoice = shipment.invoice;
    const unpaidPaise = invoice ? Math.max(0, invoice.totalPaise - invoice.paidPaise) : 0;
    const estTotalPaise =
      (shipment.agreedPricePaise || 0) + Math.round((shipment.transportCost || 0) * 100);

    const pendingAdjustments = (shipment.adjustments || []).filter(
      (a) => a.status === 'PROPOSED'
    );
    const resolvedAdjustments = (shipment.adjustments || []).filter(
      (a) => a.status !== 'PROPOSED'
    );

    const isOverdue =
      invoice &&
      ['OPEN', 'PARTIALLY_PAID'].includes(invoice.status) &&
      new Date(invoice.dueDate).getTime() < Date.now();

    return (
      <View style={styles.card}>
        {/* Header Row */}
        <View style={styles.cardHeader}>
          <Text style={styles.productName} numberOfLines={1}>
            {shipment.product?.name || 'Product Lot'} ({shipment.quantity} {unit})
          </Text>
          <View style={[styles.badge, { backgroundColor: meta.bg }]}>
            <Text style={[styles.badgeText, { color: meta.text }]}>{meta.label}</Text>
          </View>
        </View>

        {/* Buyer + AI Quality Snapshot */}
        <View style={styles.buyerRow}>
          <Text style={styles.buyerText} numberOfLines={1}>
            Buyer: <Text style={styles.buyerBold}>{buyerName}</Text>
            {shipment.buyer?.phone ? ` • ${shipment.buyer.phone}` : ''}
          </Text>
        </View>

        {shipment.qualityCertSnapshot?.grade && (
          <View style={styles.certPill}>
            <Ionicons name="shield-checkmark-outline" size={13} color="#15803D" />
            <Text style={styles.certText}>
              Frozen Cert: {shipment.qualityCertSnapshot.grade}
              {shipment.qualityCertSnapshot.moistureEstimatePercent !== undefined
                ? ` • ${shipment.qualityCertSnapshot.moistureEstimatePercent}% moisture`
                : ''}
            </Text>
          </View>
        )}

        {/* Real Invoice / Khata Box */}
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
              <Text style={styles.unbilledText}>Posted on dispatch</Text>
            )}
          </View>

          <View style={styles.financeColRight}>
            <Text style={styles.financeLabel}>
              {invoice ? (unpaidPaise > 0 ? 'Pending Due' : 'Invoice Total') : 'Deal Value'}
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

        {/* Credit Hold Alert Box */}
        {shipment.status === 'CREDIT_HOLD' && (
          <View style={styles.holdBox}>
            <View style={styles.holdHeader}>
              <Ionicons name="hand-left-outline" size={16} color="#B91C1C" />
              <Text style={styles.holdTitle}>Dispatch Blocked by Credit Control</Text>
            </View>
            <Text style={styles.holdReason}>
              {shipment.creditHoldReason || 'Buyer breached credit limit or overdue threshold.'}
            </Text>
            <TouchableOpacity
              style={styles.overrideBtn}
              onPress={() => openOverrideModal(shipment)}
            >
              <Ionicons name="key-outline" size={16} color="#FFF" style={{ marginRight: 6 }} />
              <Text style={styles.btnTextWhite}>Approve Audited Override &amp; Dispatch</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Pending Buyer Weighbridge Adjustments */}
        {pendingAdjustments.map((adj) => {
          const isReviewing = reviewingAdjId === adj.id;
          return (
            <View key={adj.id} style={styles.adjBox}>
              <View style={styles.adjHeader}>
                <Ionicons name="scale-outline" size={16} color="#C2410C" />
                <Text style={styles.adjTitle}>
                  Weighbridge Claim: {adj.reason.replace(/_/g, ' ')}
                </Text>
              </View>
              <Text style={styles.adjMeta}>
                Weight: {adj.dispatchedWeightKg} kg → {adj.receivedWeightKg} kg • Requested Cut:{' '}
                <Text style={styles.adjBold}>{formatPaise(adj.deductionPaise)}</Text>
              </Text>
              {adj.note ? <Text style={styles.adjNote}>"{adj.note}"</Text> : null}

              <View style={styles.adjActions}>
                <TouchableOpacity
                  style={[styles.adjBtnReject, isReviewing && styles.btnDisabled]}
                  onPress={() => confirmReviewAdjustment(adj, 'REJECTED')}
                  disabled={isReviewing}
                >
                  <Text style={styles.adjBtnRejectText}>Reject</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.adjBtnApprove, isReviewing && styles.btnDisabled]}
                  onPress={() => confirmReviewAdjustment(adj, 'APPROVED')}
                  disabled={isReviewing}
                >
                  {isReviewing ? (
                    <ActivityIndicator color="#FFF" size="small" />
                  ) : (
                    <Text style={styles.btnTextWhite}>
                      Approve Cut ({formatPaise(adj.deductionPaise)})
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          );
        })}

        {/* Resolved Adjustment Audit Note */}
        {resolvedAdjustments.length > 0 && pendingAdjustments.length === 0 && (
          <Text style={styles.resolvedAdjText}>
            Weighbridge log: {resolvedAdjustments[0].status} (
            {resolvedAdjustments[0].reason.replace(/_/g, ' ')},{' '}
            {formatPaise(resolvedAdjustments[0].deductionPaise)})
          </Text>
        )}

        {/* Primary Action / Dispatch Status Footer */}
        {shipment.status === 'PENDING' && (
          <TouchableOpacity
            style={styles.dispatchBtn}
            onPress={() => openDispatchModal(shipment)}
            activeOpacity={0.85}
          >
            <Ionicons name="bus-outline" size={18} color="#FFF" style={{ marginRight: 8 }} />
            <Text style={styles.btnTextWhite}>Dispatch Truck (Run Credit Check)</Text>
          </TouchableOpacity>
        )}

        {(shipment.status === 'IN_TRANSIT' ||
          shipment.status === 'WEIGHBRIDGE_CHECK' ||
          shipment.status === 'DELIVERED') && (
          <View
            style={[
              styles.infoBox,
              shipment.status === 'DELIVERED' ? styles.infoBoxDelivered : styles.infoBoxTransit,
            ]}
          >
            <Text style={styles.driverText}>
              {shipment.driverName || 'Driver assigned'}
              {shipment.vehicleNumber ? ` • ${shipment.vehicleNumber}` : ''}
              {shipment.dispatchedWeightKg ? ` • ${shipment.dispatchedWeightKg} kg out` : ''}
              {shipment.receivedWeightKg ? ` / ${shipment.receivedWeightKg} kg in` : ''}
            </Text>
            <Text
              style={[
                styles.trackingText,
                shipment.status === 'DELIVERED' ? styles.textGreen : styles.textBlue,
              ]}
            >
              {shipment.status === 'DELIVERED'
                ? 'Delivered • Invoice finalized in Khata'
                : shipment.status === 'WEIGHBRIDGE_CHECK'
                  ? 'Weighbridge inspection in progress'
                  : 'In Transit • Awaiting buyer delivery confirmation'}
            </Text>
            {shipment.status === 'DELIVERED' && shipment.buyer?.id && (
              <TouchableOpacity
                style={styles.reviewBuyerBtn}
                onPress={() =>
                  navigation.navigate('ReviewForm', {
                    revieweeId: shipment.buyer?.id,
                    revieweeName:
                      shipment.buyer?.businessName ||
                      shipment.buyer?.name ||
                      'the Buyer',
                    shipmentId: shipment.id,
                    productName: shipment.product?.name,
                    roleContext: 'SELLER_TO_BUYER',
                  })
                }
              >
                <Ionicons name="star-outline" size={15} color="#FFF" />
                <Text style={styles.reviewBuyerBtnText}>Review Buyer</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.iconBtn}>
          <Ionicons name="arrow-back" size={24} color="#0F172A" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>My Sales &amp; Dispatches</Text>
        <TouchableOpacity onPress={onRefresh} style={styles.iconBtn}>
          <Ionicons name="refresh-outline" size={22} color="#475569" />
        </TouchableOpacity>
      </View>

      {/* Summary Strip */}
      <View style={styles.summaryRow}>
        <View style={styles.summaryCard}>
          <Text style={styles.summaryLabel}>Needs Action</Text>
          <Text style={[styles.summaryValue, metrics.actionCount > 0 && styles.textRed]}>
            {metrics.actionCount}
          </Text>
        </View>
        <View style={styles.summaryCard}>
          <Text style={styles.summaryLabel}>In Transit</Text>
          <Text style={[styles.summaryValue, styles.textBlue]}>{metrics.inTransitCount}</Text>
        </View>
        <View style={styles.summaryCard}>
          <Text style={styles.summaryLabel}>Open Bills</Text>
          <Text style={styles.summaryValue} numberOfLines={1}>
            {formatPaise(metrics.openReceivablePaise)}
          </Text>
        </View>
      </View>

      {/* Filter Tabs */}
      <View style={styles.filterRow}>
        {(
          [
            { key: 'ALL', label: `All (${metrics.total})` },
            { key: 'ACTION', label: `Action (${metrics.actionCount})` },
            { key: 'IN_TRANSIT', label: `Transit (${metrics.inTransitCount})` },
            { key: 'DELIVERED', label: `Done (${metrics.deliveredCount})` },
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
          <TouchableOpacity onPress={() => fetchSales(false)}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* List */}
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#16A34A" />
        </View>
      ) : (
        <FlatList
          data={filteredShipments}
          keyExtractor={(item) => item.id}
          renderItem={renderShipment}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <Ionicons name="bus-outline" size={48} color="#CBD5E1" />
              <Text style={styles.emptyText}>
                {activeFilter === 'ALL'
                  ? 'No outgoing sales or dispatches yet.'
                  : 'No shipments in this category.'}
              </Text>
            </View>
          }
        />
      )}

      {/* ─── Modal 1: Dispatch Truck (Triggers Credit-Hold Gate) ─── */}
      <Modal
        visible={dispatchModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setDispatchModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalContent}>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={styles.modalTitle}>Dispatch Truck</Text>
                  <Text style={styles.modalSub}>
                    {activeShipment?.product?.name} →{' '}
                    {activeShipment?.buyer?.businessName || activeShipment?.buyer?.name}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setDispatchModalVisible(false)}>
                  <Ionicons name="close-circle" size={28} color="#94A3B8" />
                </TouchableOpacity>
              </View>

              <View style={styles.twoColRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>Weighbridge Out (KG)</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="decimal-pad"
                    value={dispatchedWeightKg}
                    onChangeText={setDispatchedWeightKg}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>Freight Cost (₹)</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="decimal-pad"
                    value={transportCost}
                    onChangeText={setTransportCost}
                  />
                </View>
              </View>

              <Text style={styles.inputLabel}>Vehicle Number</Text>
              <TextInput
                style={styles.input}
                value={vehicleNumber}
                onChangeText={setVehicleNumber}
                placeholder="e.g. HR-10-CD-7789"
                autoCapitalize="characters"
              />

              <Text style={styles.inputLabel}>Driver Name</Text>
              <TextInput
                style={styles.input}
                value={driverName}
                onChangeText={setDriverName}
                placeholder="Driver full name"
              />

              <Text style={styles.inputLabel}>Driver Phone</Text>
              <TextInput
                style={styles.input}
                value={driverPhone}
                onChangeText={setDriverPhone}
                placeholder="+9198XXXXXXXX"
                keyboardType="phone-pad"
              />

              <TouchableOpacity
                style={[styles.dispatchBtn, submittingDispatch && styles.btnDisabled]}
                onPress={handleDispatchSubmit}
                disabled={submittingDispatch}
              >
                {submittingDispatch ? (
                  <ActivityIndicator color="#FFF" />
                ) : (
                  <Text style={styles.btnTextWhite}>Run Credit Check &amp; Dispatch</Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ─── Modal 2: Credit Hold Breach Details + Audited Override ─── */}
      <Modal
        visible={overrideModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setOverrideModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalContent}>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={[styles.modalTitle, styles.textRed]}>Credit Hold Triggered</Text>
                  <Text style={styles.modalSub}>
                    {overrideTarget?.buyer?.businessName || overrideTarget?.buyer?.name}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setOverrideModalVisible(false)}>
                  <Ionicons name="close-circle" size={28} color="#94A3B8" />
                </TouchableOpacity>
              </View>

              <View style={styles.gateSummaryBox}>
                <Text style={styles.gateReasonText}>
                  {overrideGateDetails?.holdReason ||
                    overrideTarget?.creditHoldReason ||
                    'Buyer exceeded credit limit or overdue terms.'}
                </Text>

                {overrideGateDetails?.projectedExposurePaise !== undefined && (
                  <View style={styles.gateMetricsGrid}>
                    <View style={styles.gateMetric}>
                      <Text style={styles.gateMetricLabel}>Current Exposure</Text>
                      <Text style={styles.gateMetricVal}>
                        {formatPaise(overrideGateDetails.currentBalancePaise)}
                      </Text>
                    </View>
                    <View style={styles.gateMetric}>
                      <Text style={styles.gateMetricLabel}>After Dispatch</Text>
                      <Text style={[styles.gateMetricVal, styles.textRed]}>
                        {formatPaise(overrideGateDetails.projectedExposurePaise)}
                      </Text>
                    </View>
                    <View style={styles.gateMetric}>
                      <Text style={styles.gateMetricLabel}>Credit Limit</Text>
                      <Text style={styles.gateMetricVal}>
                        {formatPaise(overrideGateDetails.creditLimitPaise)}
                      </Text>
                    </View>
                    <View style={styles.gateMetric}>
                      <Text style={styles.gateMetricLabel}>Oldest Overdue</Text>
                      <Text style={[styles.gateMetricVal, styles.textRed]}>
                        {overrideGateDetails.overdueDays ?? 0}d (max{' '}
                        {overrideGateDetails.maxOverdueDays ?? 30}d)
                      </Text>
                    </View>
                  </View>
                )}
              </View>

              <Text style={styles.inputLabel}>Override Audit Reason (Logged Permanently)</Text>
              <TextInput
                style={[styles.input, { minHeight: 72, textAlignVertical: 'top' }]}
                multiline
                value={overrideReason}
                onChangeText={setOverrideReason}
                placeholder="e.g. Buyer handed over post-dated cheque #8821 for ₹50,000"
                placeholderTextColor="#94A3B8"
              />

              <TouchableOpacity
                style={[styles.overrideBtn, submittingOverride && styles.btnDisabled]}
                onPress={handleOverrideSubmit}
                disabled={submittingOverride}
              >
                {submittingOverride ? (
                  <ActivityIndicator color="#FFF" />
                ) : (
                  <Text style={styles.btnTextWhite}>Log Override &amp; Release Truck</Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },

  // Header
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

  // Summary Strip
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

  // Filter Tabs
  filterRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 6,
  },
  filterChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#E2E8F0',
  },
  filterChipActive: { backgroundColor: '#0F172A' },
  filterText: { fontSize: 11, fontWeight: '700', color: '#475569' },
  filterTextActive: { color: '#FFF' },

  // Error Banner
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

  // Card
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

  buyerRow: { marginBottom: 8 },
  buyerText: { fontSize: 13, color: '#64748B' },
  buyerBold: { fontWeight: '700', color: '#334155' },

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

  // Finance Box
  financeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 12,
  },
  financeCol: { flex: 1, paddingRight: 8 },
  financeColRight: { alignItems: 'flex-end' },
  financeLabel: { fontSize: 10, fontWeight: '700', color: '#64748B', textTransform: 'uppercase' },
  invoiceStatusText: { fontSize: 13, fontWeight: '800', marginTop: 3 },
  dueDateText: { fontSize: 11, color: '#64748B', marginTop: 2 },
  unbilledText: { fontSize: 12, fontWeight: '600', color: '#64748B', marginTop: 3 },
  financeAmount: { fontSize: 16, fontWeight: '800', marginTop: 3 },
  paidSubText: { fontSize: 11, color: '#15803D', fontWeight: '600', marginTop: 2 },

  // Credit Hold Box
  holdBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
  },
  holdHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  holdTitle: { fontSize: 13, fontWeight: '800', color: '#B91C1C' },
  holdReason: { fontSize: 12, color: '#7F1D1D', lineHeight: 17, marginBottom: 10 },
  overrideBtn: {
    flexDirection: 'row',
    backgroundColor: '#B91C1C',
    paddingVertical: 12,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },

  // Weighbridge Adjustment Box
  adjBox: {
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FED7AA',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
  },
  adjHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  adjTitle: { fontSize: 13, fontWeight: '800', color: '#C2410C' },
  adjMeta: { fontSize: 12, color: '#7C2D12', lineHeight: 17 },
  adjBold: { fontWeight: '800' },
  adjNote: { fontSize: 12, fontStyle: 'italic', color: '#9A3412', marginTop: 4 },
  adjActions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  adjBtnReject: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
  },
  adjBtnRejectText: { fontSize: 12, fontWeight: '800', color: '#475569' },
  adjBtnApprove: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#EA580C',
    alignItems: 'center',
  },
  resolvedAdjText: { fontSize: 11, color: '#64748B', fontWeight: '600', marginBottom: 8 },

  // Dispatch & Status Info
  dispatchBtn: {
    flexDirection: 'row',
    backgroundColor: '#0F172A',
    paddingVertical: 13,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  btnTextWhite: { color: '#FFF', fontWeight: '800', fontSize: 13 },
  btnDisabled: { opacity: 0.55 },

  infoBox: { padding: 11, borderRadius: 10, borderWidth: 1 },
  infoBoxTransit: { backgroundColor: '#EFF6FF', borderColor: '#BFDBFE' },
  infoBoxDelivered: { backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' },
  driverText: { fontSize: 12, fontWeight: '700', color: '#1E293B' },
  trackingText: { fontSize: 12, fontWeight: '700', marginTop: 4 },
  reviewBuyerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 9,
    backgroundColor: '#0F172A',
    borderRadius: 8,
    paddingVertical: 9,
  },
  reviewBuyerBtnText: { color: '#FFF', fontSize: 12, fontWeight: '800' },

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

  gateSummaryBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  gateReasonText: { fontSize: 13, fontWeight: '700', color: '#991B1B', lineHeight: 18 },
  gateMetricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#FECACA',
  },
  gateMetric: { width: '47%' },
  gateMetricLabel: { fontSize: 10, fontWeight: '700', color: '#7F1D1D', textTransform: 'uppercase' },
  gateMetricVal: { fontSize: 13, fontWeight: '800', color: '#0F172A', marginTop: 2 },
});