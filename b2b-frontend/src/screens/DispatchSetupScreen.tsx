import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import apiClient from '../api/client';

const SETUP_ENDPOINT = '/shipments/setup';
const OVERRIDE_ENDPOINT = '/shipments/override-dispatch';

interface GateDetails {
  currentBalancePaise?: number;
  projectedExposurePaise?: number;
  creditLimitPaise?: number;
  overdueDays?: number;
  maxOverdueDays?: number;
  holdReason?: string;
}

const formatPaise = (paise?: number | null) =>
  `₹${((paise || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export default function DispatchSetupScreen({ route, navigation }: any) {
  const {
    negotiationId,
    shipmentId: initialShipmentId,
    quantity,
    productName,
    buyerName,
    initialTransportCost,
    initialDriverName,
    initialDriverPhone,
    initialVehicleNumber,
    initialDispatchedWeightKg,
    initialStatus,
    initialHoldReason,
  } = route?.params || {};

  // Tracks shipmentId if passed in OR created during Scenario B so the seller can dispatch immediately
  const [activeShipmentId, setActiveShipmentId] = useState<string | undefined>(initialShipmentId);

  const [transportCost, setTransportCost] = useState(
    initialTransportCost !== undefined && initialTransportCost !== null
      ? String(initialTransportCost)
      : '0'
  );
  const [dispatchedWeightKg, setDispatchedWeightKg] = useState(
    initialDispatchedWeightKg !== undefined && initialDispatchedWeightKg !== null
      ? String(initialDispatchedWeightKg)
      : quantity !== undefined && quantity !== null
        ? String(quantity)
        : ''
  );
  const [driverName, setDriverName] = useState(initialDriverName || '');
  const [driverPhone, setDriverPhone] = useState(initialDriverPhone || '');
  const [vehicleNumber, setVehicleNumber] = useState(initialVehicleNumber || '');
  const [loading, setLoading] = useState(false);

  // Audited Credit Hold Override state
  const [overrideModalVisible, setOverrideModalVisible] = useState(initialStatus === 'CREDIT_HOLD');
  const [gateDetails, setGateDetails] = useState<GateDetails | null>(
    initialHoldReason ? { holdReason: initialHoldReason } : null
  );
  const [overrideReason, setOverrideReason] = useState('');
  const [submittingOverride, setSubmittingOverride] = useState(false);

  if (!negotiationId && !activeShipmentId) {
    return (
      <SafeAreaView style={styles.container} edges={['top']}>
        <View style={styles.fallbackCenter}>
          <Ionicons name="alert-circle-outline" size={44} color="#94A3B8" />
          <Text style={styles.fallbackText}>Missing shipment or negotiation reference.</Text>
          <TouchableOpacity style={styles.fallbackBtn} onPress={() => navigation.goBack()}>
            <Text style={styles.btnText}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const isDispatchMode = Boolean(activeShipmentId);

  const buildPayload = (targetShipmentId?: string) => {
    const costNum = transportCost.trim() === '' ? 0 : Number(transportCost);
    const weightNum = Number(dispatchedWeightKg || quantity);
    const qtyNum = quantity !== undefined ? Number(quantity) : weightNum;

    const cleanDigits = driverPhone.replace(/\D/g, '');
    const normalizedDriverPhone =
      cleanDigits.length === 10
        ? `+91${cleanDigits}`
        : driverPhone.trim() || undefined;

    return {
      costNum,
      weightNum,
      payload: {
        negotiationId: targetShipmentId ? undefined : negotiationId,
        shipmentId: targetShipmentId,
        quantity: Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : undefined,
        transportCost: costNum,
        dispatchedWeightKg: weightNum,
        driverName: driverName.trim(),
        driverPhone: normalizedDriverPhone,
        vehicleNumber: vehicleNumber.trim().toUpperCase(),
      },
    };
  };

  const validateForm = (costNum: number, weightNum: number): boolean => {
    if (!Number.isFinite(costNum) || costNum < 0) {
      Alert.alert('Invalid Freight', 'Transport cost must be 0 or greater.');
      return false;
    }
    if (!Number.isFinite(weightNum) || weightNum <= 0) {
      Alert.alert('Invalid Weight', 'Enter a valid dispatched weight greater than 0 KG.');
      return false;
    }
    if (driverName.trim().length < 2) {
      Alert.alert('Missing Driver', 'Enter the driver name (at least 2 characters).');
      return false;
    }
    if (vehicleNumber.trim().length < 4) {
      Alert.alert('Missing Vehicle', 'Enter a valid vehicle number (e.g. HR-10-CD-7789).');
      return false;
    }
    return true;
  };

  const runDispatchForShipment = async (targetShipmentId: string) => {
    const { costNum, weightNum, payload } = buildPayload(targetShipmentId);
    if (!validateForm(costNum, weightNum)) return;

    setLoading(true);
    try {
      const res = await apiClient.post(SETUP_ENDPOINT, payload);
      Alert.alert(
        'Truck Dispatched',
        res.data?.message || 'Truck dispatched and provisional invoice posted to Khata.'
      );
      navigation.goBack();
    } catch (error: any) {
      const status = error?.response?.status;
      const data = error?.response?.data;

      if (status === 409 && data?.status === 'CREDIT_HOLD') {
        setGateDetails(data?.gateDetails || { holdReason: data?.error });
        setOverrideReason('');
        setOverrideModalVisible(true);
      } else {
        Alert.alert('Dispatch Error', data?.error || 'Failed to dispatch truck.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async () => {
    if (activeShipmentId) {
      await runDispatchForShipment(activeShipmentId);
      return;
    }

    const { costNum, weightNum, payload } = buildPayload(undefined);
    if (!validateForm(costNum, weightNum)) return;

    setLoading(true);
    try {
      const res = await apiClient.post(SETUP_ENDPOINT, payload);
      const createdId: string | undefined = res.data?.data?.id;

      if (createdId) {
        setActiveShipmentId(createdId);
        Alert.alert(
          'Shipment Prepared',
          'Deal price and AI quality certificate are now locked on this shipment. Dispatch now to run the Khata credit check?',
          [
            { text: 'Later', style: 'cancel', onPress: () => navigation.goBack() },
            {
              text: 'Dispatch Now',
              onPress: () => runDispatchForShipment(createdId),
            },
          ]
        );
      } else {
        Alert.alert('Shipment Prepared', res.data?.message || 'Shipment created successfully.');
        navigation.goBack();
      }
    } catch (error: any) {
      const status = error?.response?.status;
      const existingId: string | undefined = error?.response?.data?.shipmentId;

      if (status === 409 && existingId) {
        setActiveShipmentId(existingId);
        Alert.alert(
          'Shipment Already Exists',
          'A pending shipment is already linked to this deal. Tap Dispatch Truck to run the credit check and release it.'
        );
      } else {
        Alert.alert('Setup Error', error?.response?.data?.error || 'Failed to setup dispatch.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleOverrideSubmit = async () => {
    if (!activeShipmentId) return;

    if (overrideReason.trim().length < 5) {
      return Alert.alert(
        'Audit Reason Required',
        'Enter a clear override reason (minimum 5 characters) for the credit audit log.'
      );
    }

    const { costNum, weightNum, payload } = buildPayload(activeShipmentId);
    if (!validateForm(costNum, weightNum)) return;

    setSubmittingOverride(true);
    try {
      const res = await apiClient.post(OVERRIDE_ENDPOINT, {
        ...payload,
        shipmentId: activeShipmentId,
        reason: overrideReason.trim(),
      });

      setOverrideModalVisible(false);
      Alert.alert(
        'Override Approved & Dispatched',
        res.data?.message || 'Credit override logged and truck dispatched.'
      );
      navigation.goBack();
    } catch (error: any) {
      Alert.alert(
        'Override Failed',
        error?.response?.data?.error || 'Could not override credit hold.'
      );
    } finally {
      setSubmittingOverride(false);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color="#0F172A" />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>
            {isDispatchMode ? 'Dispatch Truck' : 'Prepare Dispatch'}
          </Text>
          {(productName || buyerName) && (
            <Text style={styles.headerSub} numberOfLines={1}>
              {[productName, buyerName].filter(Boolean).join(' → ')}
            </Text>
          )}
        </View>
        <View style={{ width: 40 }} />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Context Banner */}
          <View style={styles.infoBanner}>
            <Ionicons
              name={isDispatchMode ? 'shield-checkmark-outline' : 'document-text-outline'}
              size={18}
              color="#1D4ED8"
            />
            <Text style={styles.infoBannerText}>
              {isDispatchMode
                ? 'Submitting runs an automatic Khata credit-limit & overdue check, deducts physical stock, and posts a provisional invoice.'
                : 'Locks the negotiated price, outbound weight, and AI grain quality certificate onto a pending shipment.'}
            </Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionLabel}>Weighbridge &amp; Freight</Text>

            <View style={styles.twoColRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.inputLabel}>Outbound Weight (KG)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. 1000"
                  placeholderTextColor="#94A3B8"
                  keyboardType="decimal-pad"
                  value={dispatchedWeightKg}
                  onChangeText={setDispatchedWeightKg}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.inputLabel}>Freight Cost (₹)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="0"
                  placeholderTextColor="#94A3B8"
                  keyboardType="decimal-pad"
                  value={transportCost}
                  onChangeText={setTransportCost}
                />
              </View>
            </View>

            <Text style={styles.sectionLabel}>Driver &amp; Vehicle</Text>

            <Text style={styles.inputLabel}>Vehicle Number *</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. HR-10-CD-7789"
              placeholderTextColor="#94A3B8"
              autoCapitalize="characters"
              value={vehicleNumber}
              onChangeText={setVehicleNumber}
            />

            <Text style={styles.inputLabel}>Driver Name *</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Sandeep Kumar"
              placeholderTextColor="#94A3B8"
              autoCapitalize="words"
              value={driverName}
              onChangeText={setDriverName}
            />

            <Text style={styles.inputLabel}>Driver Phone (Optional)</Text>
            <TextInput
              style={styles.input}
              placeholder="10-digit mobile number"
              placeholderTextColor="#94A3B8"
              keyboardType="phone-pad"
              value={driverPhone}
              onChangeText={setDriverPhone}
            />

            <TouchableOpacity
              style={[styles.btn, loading && styles.btnDisabled]}
              onPress={handleSubmit}
              disabled={loading}
              activeOpacity={0.85}
            >
              {loading ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <>
                  <Ionicons
                    name={isDispatchMode ? 'bus-outline' : 'checkmark-circle-outline'}
                    size={18}
                    color="#FFF"
                    style={{ marginRight: 8 }}
                  />
                  <Text style={styles.btnText}>
                    {isDispatchMode ? 'Run Credit Check & Dispatch Truck' : 'Prepare Pending Shipment'}
                  </Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* ─── Credit Hold Breach & Audited Override Modal ─── */}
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
                  <Text style={styles.modalTitleDanger}>Dispatch Blocked: Credit Hold</Text>
                  <Text style={styles.modalSub}>
                    Review buyer exposure before approving a manual override
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setOverrideModalVisible(false)}>
                  <Ionicons name="close-circle" size={28} color="#94A3B8" />
                </TouchableOpacity>
              </View>

              <View style={styles.gateBox}>
                <Text style={styles.gateReason}>
                  {gateDetails?.holdReason ||
                    'Buyer exceeded their configured credit limit or overdue days threshold.'}
                </Text>

                {gateDetails?.projectedExposurePaise !== undefined && (
                  <View style={styles.gateGrid}>
                    <View style={styles.gateCell}>
                      <Text style={styles.gateCellLabel}>Current Balance</Text>
                      <Text style={styles.gateCellValue}>
                        {formatPaise(gateDetails.currentBalancePaise)}
                      </Text>
                    </View>
                    <View style={styles.gateCell}>
                      <Text style={styles.gateCellLabel}>After Dispatch</Text>
                      <Text style={[styles.gateCellValue, styles.textDanger]}>
                        {formatPaise(gateDetails.projectedExposurePaise)}
                      </Text>
                    </View>
                    <View style={styles.gateCell}>
                      <Text style={styles.gateCellLabel}>Credit Limit</Text>
                      <Text style={styles.gateCellValue}>
                        {formatPaise(gateDetails.creditLimitPaise)}
                      </Text>
                    </View>
                    <View style={styles.gateCell}>
                      <Text style={styles.gateCellLabel}>Oldest Overdue</Text>
                      <Text style={[styles.gateCellValue, styles.textDanger]}>
                        {gateDetails.overdueDays ?? 0}d (max {gateDetails.maxOverdueDays ?? 30}d)
                      </Text>
                    </View>
                  </View>
                )}
              </View>

              <Text style={styles.inputLabel}>Override Audit Reason (Permanent Log) *</Text>
              <TextInput
                style={[styles.input, { minHeight: 74, textAlignVertical: 'top' }]}
                multiline
                placeholder="e.g. Received post-dated cheque #4412 for ₹50,000"
                placeholderTextColor="#94A3B8"
                value={overrideReason}
                onChangeText={setOverrideReason}
              />

              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={styles.cancelBtn}
                  onPress={() => {
                    setOverrideModalVisible(false);
                    navigation.goBack();
                  }}
                  disabled={submittingOverride}
                >
                  <Text style={styles.cancelBtnText}>Keep on Hold</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.overrideBtn, submittingOverride && styles.btnDisabled]}
                  onPress={handleOverrideSubmit}
                  disabled={submittingOverride}
                >
                  {submittingOverride ? (
                    <ActivityIndicator color="#FFF" />
                  ) : (
                    <Text style={styles.btnText}>Log Override &amp; Dispatch</Text>
                  )}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  fallbackCenter: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  fallbackText: { fontSize: 15, color: '#64748B', marginTop: 10, marginBottom: 16 },
  fallbackBtn: { backgroundColor: '#0F172A', paddingHorizontal: 20, paddingVertical: 12, borderRadius: 10 },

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
  backBtn: { width: 40, height: 40, justifyContent: 'center', alignItems: 'center' },
  headerCenter: { flex: 1, alignItems: 'center', paddingHorizontal: 8 },
  headerTitle: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
  headerSub: { fontSize: 12, color: '#64748B', marginTop: 2 },

  content: { padding: 16, paddingBottom: 40 },

  infoBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  infoBannerText: { flex: 1, fontSize: 12, color: '#1E40AF', lineHeight: 18, fontWeight: '600' },

  card: {
    backgroundColor: '#FFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginBottom: 12,
    marginTop: 4,
  },
  twoColRow: { flexDirection: 'row', gap: 10 },
  inputLabel: { fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 6 },
  input: {
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    marginBottom: 14,
    fontSize: 15,
    color: '#0F172A',
  },

  btn: {
    flexDirection: 'row',
    backgroundColor: '#0F172A',
    paddingVertical: 15,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  btnDisabled: { opacity: 0.55 },
  btnText: { color: '#FFF', fontSize: 14, fontWeight: '800' },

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
  modalTitleDanger: { fontSize: 18, fontWeight: '800', color: '#B91C1C' },
  modalSub: { fontSize: 12, color: '#64748B', marginTop: 2 },

  gateBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  gateReason: { fontSize: 13, fontWeight: '700', color: '#991B1B', lineHeight: 18 },
  gateGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#FECACA',
  },
  gateCell: { width: '47%' },
  gateCellLabel: { fontSize: 10, fontWeight: '700', color: '#7F1D1D', textTransform: 'uppercase' },
  gateCellValue: { fontSize: 13, fontWeight: '800', color: '#0F172A', marginTop: 2 },
  textDanger: { color: '#DC2626' },

  modalActions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  cancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: { fontSize: 13, fontWeight: '800', color: '#475569' },
  overrideBtn: {
    flex: 1,
    backgroundColor: '#B91C1C',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});