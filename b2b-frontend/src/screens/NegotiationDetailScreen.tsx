import React, { useState, useEffect, useContext, useRef, useCallback } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Modal,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { AuthContext } from '../context/AuthContext';
import apiClient from '../api/client';

type ScrollViewRef = React.ComponentRef<typeof ScrollView>;

// Verify this matches the POST route for setupDispatch in your shipments.routes.js
const SHIPMENT_DISPATCH_ENDPOINT = '/shipments/setup';

interface OfferItem {
  id: string;
  senderId: string;
  price: number;
  quantity?: number | null;
  message?: string | null;
  status: string;
  createdAt: string;
}

interface QualityReport {
  grade?: string;
  purityPercent?: number;
  moistureEstimatePercent?: number;
}

interface ShipmentSummary {
  id: string;
  status: string;
  driverName?: string | null;
  vehicleNumber?: string | null;
  creditHoldReason?: string | null;
}

interface NegotiationThread {
  id: string;
  buyerId: string;
  sellerId: string;
  status: 'ACTIVE' | 'ACCEPTED' | 'REJECTED' | 'COMPLETED' | string;
  buyer?: { id?: string; name?: string; businessName?: string | null; city?: string | null } | null;
  seller?: { id?: string; name?: string; businessName?: string | null; city?: string | null } | null;
  product?: {
    id: string;
    name: string;
    price: number;
    unit?: string;
    stock?: number;
    reservedStock?: number;
    mandiName?: string | null;
    aiQualityReport?: QualityReport | null;
  } | null;
  offers: OfferItem[];
  shipments?: ShipmentSummary | null;
}

const formatRupees = (val: number) =>
  `₹${Number(val || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export default function NegotiationDetailScreen({ route, navigation }: any) {
  const { negotiationId } = route.params;

  // @ts-ignore
  const { user } = useContext(AuthContext);
  const currentUserId = user?.id || user?.userId;
  const scrollViewRef = useRef<ScrollViewRef>(null);

  const [thread, setThread] = useState<NegotiationThread | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);

  // Counter-offer state
  const [showCounterBox, setShowCounterBox] = useState(false);
  const [counterPrice, setCounterPrice] = useState('');
  const [counterQuantity, setCounterQuantity] = useState('');
  const [counterMessage, setCounterMessage] = useState('');

  // Seller Dispatch Setup Modal state (bridges ACCEPTED negotiation -> PENDING shipment -> Credit-Gated Dispatch)
  const [dispatchModalVisible, setDispatchModalVisible] = useState(false);
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [transportCost, setTransportCost] = useState('0');
  const [dispatchedWeightKg, setDispatchedWeightKg] = useState('');
  const [dispatchLoading, setDispatchLoading] = useState(false);
  const [createdShipment, setCreatedShipment] = useState<ShipmentSummary | null>(null);

  const fetchThread = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const response = await apiClient.get(`/negotiation/${negotiationId}`);
        const data: NegotiationThread = response.data?.data;
        setThread(data);
        if (data?.shipments) {
          setCreatedShipment(data.shipments);
        }
      } catch (error: any) {
        const msg = error?.response?.data?.error || 'Could not load negotiation thread.';
        Alert.alert('Error', msg);
        if (!silent) navigation.goBack();
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [negotiationId, navigation]
  );

  useEffect(() => {
    fetchThread(false);
  }, [fetchThread]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchThread(true);
  };

  const confirmResolve = (action: 'ACCEPTED' | 'REJECTED') => {
    const title = action === 'ACCEPTED' ? 'Lock This Deal?' : 'Reject Negotiation?';
    const message =
      action === 'ACCEPTED'
        ? `Lock ${activeQty} ${unit} at ${formatRupees(finalPrice)}/${unit} (Total ${formatRupees(totalAmount)})? Stock will be reserved immediately.`
        : 'This negotiation will be closed permanently.';

    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: action === 'ACCEPTED' ? 'Lock Deal' : 'Reject',
        style: action === 'REJECTED' ? 'destructive' : 'default',
        onPress: () => handleResolve(action),
      },
    ]);
  };

  const handleResolve = async (action: 'ACCEPTED' | 'REJECTED') => {
    setActionLoading(true);
    try {
      const res = await apiClient.post('/negotiation/resolve', { negotiationId, action });
      Alert.alert(
        action === 'ACCEPTED' ? 'Deal Locked!' : 'Deal Rejected',
        res.data?.message || 'Status updated successfully.'
      );
      fetchThread(true);
    } catch (error: any) {
      const msg = error?.response?.data?.error || 'Failed to update negotiation status.';
      Alert.alert('Could Not Update Deal', msg);
    } finally {
      setActionLoading(false);
    }
  };

  const openCounterBox = () => {
    setCounterPrice(String(finalPrice || ''));
    setCounterQuantity(String(activeQty || 1));
    setCounterMessage('');
    setShowCounterBox(true);
  };

  const handleSendCounter = async () => {
    const priceNum = Number(counterPrice);
    const qtyNum = Number(counterQuantity);

    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      return Alert.alert('Invalid Price', 'Enter a positive price per unit.');
    }
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      return Alert.alert('Invalid Quantity', 'Enter a positive quantity.');
    }

    setActionLoading(true);
    try {
      await apiClient.post('/negotiation/offer', {
        negotiationId,
        price: priceNum,
        quantity: qtyNum,
        message: counterMessage.trim() || undefined,
      });
      setCounterPrice('');
      setCounterQuantity('');
      setCounterMessage('');
      setShowCounterBox(false);
      fetchThread(true);
    } catch (error: any) {
      Alert.alert('Error', error?.response?.data?.error || 'Failed to send counter-offer.');
    } finally {
      setActionLoading(false);
    }
  };

  const openDispatchModal = () => {
    setDispatchedWeightKg(String(activeQty));
    setTransportCost('0');
    setDriverName('');
    setDriverPhone('');
    setVehicleNumber('');
    setDispatchModalVisible(true);
  };

  const handlePrepareShipment = async () => {
    const transportNum = Number(transportCost || '0');
    const weightNum = Number(dispatchedWeightKg || activeQty);

    if (!Number.isFinite(transportNum) || transportNum < 0) {
      return Alert.alert('Invalid Freight', 'Transport cost must be 0 or greater.');
    }
    if (!Number.isFinite(weightNum) || weightNum <= 0) {
      return Alert.alert('Invalid Weight', 'Dispatched weight must be greater than 0.');
    }

    setDispatchLoading(true);
    try {
      const res = await apiClient.post(SHIPMENT_DISPATCH_ENDPOINT, {
        negotiationId: thread?.id,
        quantity: activeQty,
        transportCost: transportNum,
        dispatchedWeightKg: weightNum,
        driverName: driverName.trim() || undefined,
        driverPhone: driverPhone.trim() || undefined,
        vehicleNumber: vehicleNumber.trim().toUpperCase() || undefined,
      });

      const shipment: ShipmentSummary | undefined = res.data?.data;
      if (shipment) {
        setCreatedShipment(shipment);
      }
      setDispatchModalVisible(false);
      Alert.alert(
        'Shipment Prepared',
        res.data?.message ||
          'Shipment created with locked price and AI quality snapshot. Dispatch it from your Shipments tab to run the Khata credit check.'
      );
    } catch (error: any) {
      const status = error?.response?.status;
      const existingId = error?.response?.data?.shipmentId;
      if (status === 409 && existingId) {
        setCreatedShipment({ id: existingId, status: 'PENDING' });
        setDispatchModalVisible(false);
        Alert.alert('Already Prepared', 'A shipment already exists for this deal. Manage it from your Shipments tab.');
      } else {
        Alert.alert('Dispatch Error', error?.response?.data?.error || 'Failed to prepare shipment.');
      }
    } finally {
      setDispatchLoading(false);
    }
  };

  if (loading || !thread) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#16A34A" />
      </View>
    );
  }

  const offers = thread.offers || [];
  const latestOffer = offers.length > 0 ? offers[offers.length - 1] : null;
  const isActive = thread.status === 'ACTIVE';
  const isAccepted = thread.status === 'ACCEPTED';
  const isRejected = thread.status === 'REJECTED';
  const isCompleted = thread.status === 'COMPLETED';
  const isBuyer = thread.buyerId === currentUserId;

  const productName = thread.product?.name || 'Product Lot';
  const unit = thread.product?.unit || 'KG';
  const finalPrice = latestOffer?.price ?? thread.product?.price ?? 0;
  const activeQty = latestOffer?.quantity ?? 1;
  const totalAmount = finalPrice * activeQty;

  const availableStock =
    thread.product && typeof thread.product.stock === 'number'
      ? Math.max(0, thread.product.stock - (thread.product.reservedStock ?? 0))
      : null;
  const stockShortage = isActive && availableStock !== null && availableStock < activeQty;

  const isMyTurn = Boolean(latestOffer) && latestOffer!.senderId !== currentUserId;
  const otherParty = isBuyer ? thread.seller : thread.buyer;
  const otherPartyName =
    otherParty?.businessName || otherParty?.name || (isBuyer ? 'Seller' : 'Buyer');
  const quality = thread.product?.aiQualityReport;
  const linkedShipment = createdShipment || thread.shipments || null;

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* ─── Header ─── */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color="#0F172A" />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {productName}
          </Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {activeQty} {unit} • {otherPartyName} • {thread.status}
          </Text>
        </View>
        <TouchableOpacity onPress={onRefresh} style={styles.backBtn}>
          <Ionicons name="refresh-outline" size={22} color="#475569" />
        </TouchableOpacity>
      </View>

      {/* ─── Lot Context Bar (Deal Total + Available Stock + AI Quality Grade) ─── */}
      <View style={styles.contextStrip}>
        <View style={styles.contextChip}>
          <Text style={styles.contextLabel}>Current Total</Text>
          <Text style={styles.contextValue}>{formatRupees(totalAmount)}</Text>
        </View>

        {availableStock !== null && (
          <View style={[styles.contextChip, stockShortage && styles.contextChipWarn]}>
            <Text style={[styles.contextLabel, stockShortage && styles.textRed]}>Free Stock</Text>
            <Text style={[styles.contextValue, stockShortage && styles.textRed]}>
              {availableStock} {unit}
            </Text>
          </View>
        )}

        {quality?.grade && (
          <View style={[styles.contextChip, styles.contextChipCert]}>
            <Text style={styles.contextLabelCert}>AI Quality</Text>
            <Text style={styles.contextValueCert} numberOfLines={1}>
              {quality.grade}
              {quality.moistureEstimatePercent ? ` (${quality.moistureEstimatePercent}%)` : ''}
            </Text>
          </View>
        )}
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* ─── Offer History ─── */}
        <ScrollView
          style={styles.chatContainer}
          ref={scrollViewRef}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          onContentSizeChange={() => scrollViewRef.current?.scrollToEnd({ animated: true })}
        >
          {offers.map((offer) => {
            const isMe = offer.senderId === currentUserId;
            const offerQty = offer.quantity ?? 1;
            const offerTotal = offer.price * offerQty;
            return (
              <View
                key={offer.id}
                style={[styles.messageWrapper, isMe ? styles.messageMe : styles.messageThem]}
              >
                <View style={[styles.bubble, isMe ? styles.bubbleMe : styles.bubbleThem]}>
                  <View style={styles.bubbleHeaderRow}>
                    <Text style={[styles.bubblePrice, isMe ? styles.textWhite : styles.textDark]}>
                      {formatRupees(offer.price)}/{unit}
                    </Text>
                    {offer.status === 'ACCEPTED' && (
                      <View style={styles.acceptedTag}>
                        <Text style={styles.acceptedTagText}>LOCKED</Text>
                      </View>
                    )}
                  </View>
                  <Text style={[styles.bubbleSub, isMe ? styles.textWhiteMuted : styles.textMuted]}>
                    Qty: {offerQty} {unit} • Total {formatRupees(offerTotal)}
                  </Text>
                  {offer.message ? (
                    <Text style={[styles.bubbleMsg, isMe ? styles.textWhite : styles.textDark]}>
                      {offer.message}
                    </Text>
                  ) : null}
                </View>
                <Text style={[styles.timestamp, !isMe && { alignSelf: 'flex-start' }]}>
                  {isMe ? 'You' : otherPartyName} •{' '}
                  {new Date(offer.createdAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </Text>
              </View>
            );
          })}
          <View style={{ height: 20 }} />
        </ScrollView>

        {/* ─── 1A. ACTIVE DEAL (YOUR TURN) ─── */}
        {isActive && isMyTurn && !showCounterBox && (
          <View style={styles.actionBar}>
            <TouchableOpacity
              style={[styles.actionBtnReject, actionLoading && styles.btnDisabled]}
              onPress={() => confirmResolve('REJECTED')}
              disabled={actionLoading}
            >
              <Text style={styles.btnTextWhite}>Reject</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.actionBtnCounter, actionLoading && styles.btnDisabled]}
              onPress={openCounterBox}
              disabled={actionLoading}
            >
              <Text style={styles.btnTextWhite}>Counter</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.actionBtnAccept,
                (actionLoading || stockShortage) && styles.btnDisabled,
              ]}
              onPress={() => confirmResolve('ACCEPTED')}
              disabled={actionLoading || stockShortage}
            >
              {actionLoading ? (
                <ActivityIndicator color="#FFF" size="small" />
              ) : (
                <Text style={styles.btnTextWhite}>Accept</Text>
              )}
            </TouchableOpacity>
          </View>
        )}

        {/* ─── 1B. ACTIVE DEAL (WAITING FOR COUNTERPARTY) ─── */}
        {isActive && !isMyTurn && (
          <View style={[styles.bannerContainer, styles.bannerInfo]}>
            <Ionicons name="paper-plane-outline" size={20} color="#1D4ED8" />
            <Text style={[styles.bannerText, { color: '#1D4ED8' }]}>
              Offer sent! Waiting for {otherPartyName} to respond.
            </Text>
          </View>
        )}

        {/* ─── 2. ACCEPTED DEAL (BUYER VIEW — B2B Khata Flow) ─── */}
        {isAccepted && isBuyer && (
          <View style={styles.lockedCard}>
            <View style={styles.lockedHeader}>
              <Ionicons name="lock-closed" size={18} color="#15803D" />
              <Text style={styles.lockedTitle}>
                Deal Locked • {formatRupees(totalAmount)} ({activeQty} {unit})
              </Text>
            </View>
            <Text style={styles.lockedSub}>
              {linkedShipment
                ? `Shipment prepared (${linkedShipment.status})${linkedShipment.vehicleNumber ? ` • Truck ${linkedShipment.vehicleNumber}` : ''}. Track delivery & weighbridge checks in your Orders tab.`
                : 'Stock has been reserved. Waiting for the seller to prepare dispatch and post the provisional invoice to your B2B Khata.'}
            </Text>
          </View>
        )}

        {/* ─── 3. ACCEPTED DEAL (SELLER VIEW — Prepare Credit-Gated Dispatch) ─── */}
        {isAccepted && !isBuyer && (
          <View style={styles.lockedCard}>
            <View style={styles.lockedHeader}>
              <Ionicons name="checkmark-circle" size={18} color="#15803D" />
              <Text style={styles.lockedTitle}>
                Stock Reserved • {formatRupees(totalAmount)} ({activeQty} {unit})
              </Text>
            </View>
            {linkedShipment ? (
              <Text style={styles.lockedSub}>
                Shipment #{linkedShipment.id.slice(0, 8)} is {linkedShipment.status}. Open your
                Sales/Shipments screen to run the credit-limit check and dispatch the truck.
              </Text>
            ) : (
              <TouchableOpacity style={styles.dispatchBtn} onPress={openDispatchModal}>
                <Ionicons name="bus-outline" size={18} color="#FFF" style={{ marginRight: 8 }} />
                <Text style={styles.btnTextWhite}>Prepare Dispatch &amp; Freight</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* ─── 4. REJECTED DEAL ─── */}
        {isRejected && (
          <View style={[styles.bannerContainer, styles.bannerDanger]}>
            <Ionicons name="close-circle-outline" size={20} color="#B91C1C" />
            <Text style={[styles.bannerText, { color: '#B91C1C' }]}>
              This negotiation was rejected and closed.
            </Text>
          </View>
        )}

        {/* ─── 5. COMPLETED DEAL ─── */}
        {isCompleted && (
          <View style={[styles.bannerContainer, styles.bannerSuccess]}>
            <Ionicons name="checkmark-circle" size={20} color="#15803D" />
            <Text style={[styles.bannerText, { color: '#15803D' }]}>
              Deal completed and settled.
            </Text>
          </View>
        )}

        {/* ─── COUNTER-OFFER INPUT BOX ─── */}
        {isActive && showCounterBox && (
          <View style={styles.counterBox}>
            <View style={styles.counterHeader}>
              <Text style={styles.counterTitle}>Send Counter Offer</Text>
              <TouchableOpacity onPress={() => setShowCounterBox(false)}>
                <Ionicons name="close" size={24} color="#64748B" />
              </TouchableOpacity>
            </View>
            <View style={styles.counterRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.inputLabel}>Price / {unit} (₹)</Text>
                <TextInput
                  style={styles.input}
                  placeholder={`Price per ${unit}`}
                  keyboardType="decimal-pad"
                  value={counterPrice}
                  onChangeText={setCounterPrice}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.inputLabel}>Quantity ({unit})</Text>
                <TextInput
                  style={styles.input}
                  placeholder={`Qty in ${unit}`}
                  keyboardType="decimal-pad"
                  value={counterQuantity}
                  onChangeText={setCounterQuantity}
                />
              </View>
            </View>
            <TextInput
              style={styles.input}
              placeholder="Message (Optional)"
              value={counterMessage}
              onChangeText={setCounterMessage}
            />
            <TouchableOpacity
              style={[styles.sendBtn, actionLoading && styles.btnDisabled]}
              onPress={handleSendCounter}
              disabled={actionLoading}
            >
              {actionLoading ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Text style={styles.btnTextWhite}>
                  Send Offer (
                  {formatRupees((Number(counterPrice) || 0) * (Number(counterQuantity) || 0))})
                </Text>
              )}
            </TouchableOpacity>
          </View>
        )}
      </KeyboardAvoidingView>

      {/* ─── Seller Prepare Dispatch Modal ─── */}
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
              <View style={styles.counterHeader}>
                <View>
                  <Text style={styles.modalTitle}>Prepare Dispatch</Text>
                  <Text style={styles.modalSub}>
                    Locks {formatRupees(totalAmount)} + AI quality certificate onto shipment
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setDispatchModalVisible(false)}>
                  <Ionicons name="close-circle" size={28} color="#94A3B8" />
                </TouchableOpacity>
              </View>

              <View style={styles.counterRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>Dispatched Weight (KG)</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="decimal-pad"
                    value={dispatchedWeightKg}
                    onChangeText={setDispatchedWeightKg}
                    placeholder={String(activeQty)}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>Freight / Transport (₹)</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="decimal-pad"
                    value={transportCost}
                    onChangeText={setTransportCost}
                    placeholder="0"
                  />
                </View>
              </View>

              <Text style={styles.inputLabel}>Vehicle Number</Text>
              <TextInput
                style={styles.input}
                value={vehicleNumber}
                onChangeText={setVehicleNumber}
                placeholder="e.g. HR-05-AB-4412"
                autoCapitalize="characters"
              />

              <Text style={styles.inputLabel}>Driver Name</Text>
              <TextInput
                style={styles.input}
                value={driverName}
                onChangeText={setDriverName}
                placeholder="e.g. Manoj Yadav"
              />

              <Text style={styles.inputLabel}>Driver Phone</Text>
              <TextInput
                style={styles.input}
                value={driverPhone}
                onChangeText={setDriverPhone}
                placeholder="e.g. +919811112222"
                keyboardType="phone-pad"
              />

              <TouchableOpacity
                style={[styles.dispatchBtn, dispatchLoading && styles.btnDisabled]}
                onPress={handlePrepareShipment}
                disabled={dispatchLoading}
              >
                {dispatchLoading ? (
                  <ActivityIndicator color="#FFF" />
                ) : (
                  <Text style={styles.btnTextWhite}>Create Pending Shipment</Text>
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

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  backBtn: { width: 40, height: 40, justifyContent: 'center', alignItems: 'center' },
  headerCenter: { flex: 1, alignItems: 'center', paddingHorizontal: 8 },
  headerTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  headerSub: { fontSize: 11, color: '#64748B', fontWeight: '600', marginTop: 2 },

  contextStrip: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  contextChip: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  contextChipWarn: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  contextChipCert: { backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' },
  contextLabel: { fontSize: 10, fontWeight: '700', color: '#64748B', textTransform: 'uppercase' },
  contextValue: { fontSize: 13, fontWeight: '800', color: '#0F172A', marginTop: 2 },
  contextLabelCert: { fontSize: 10, fontWeight: '700', color: '#15803D', textTransform: 'uppercase' },
  contextValueCert: { fontSize: 12, fontWeight: '800', color: '#166534', marginTop: 2 },
  textRed: { color: '#DC2626' },

  chatContainer: { flex: 1, padding: 15 },
  messageWrapper: { marginBottom: 14, maxWidth: '82%' },
  messageMe: { alignSelf: 'flex-end' },
  messageThem: { alignSelf: 'flex-start' },
  bubble: { padding: 14, borderRadius: 16 },
  bubbleMe: { backgroundColor: '#2563EB', borderBottomRightRadius: 4 },
  bubbleThem: {
    backgroundColor: '#FFF',
    borderBottomLeftRadius: 4,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  bubbleHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 },
  bubblePrice: { fontSize: 18, fontWeight: '900' },
  bubbleSub: { fontSize: 12, fontWeight: '600', marginBottom: 4 },
  bubbleMsg: { fontSize: 14, marginTop: 2 },
  acceptedTag: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  acceptedTagText: { fontSize: 9, fontWeight: '800', color: '#15803D' },
  textWhite: { color: '#FFF' },
  textWhiteMuted: { color: '#DBEAFE' },
  textDark: { color: '#0F172A' },
  textMuted: { color: '#64748B' },
  timestamp: { fontSize: 10, color: '#94A3B8', marginTop: 4, alignSelf: 'flex-end' },

  actionBar: {
    flexDirection: 'row',
    padding: 14,
    backgroundColor: '#FFF',
    borderTopWidth: 1,
    borderColor: '#E2E8F0',
    gap: 10,
  },
  actionBtnReject: {
    flex: 1,
    backgroundColor: '#DC2626',
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
  },
  actionBtnCounter: {
    flex: 1,
    backgroundColor: '#EA580C',
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
  },
  actionBtnAccept: {
    flex: 1,
    backgroundColor: '#16A34A',
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
  },
  btnDisabled: { opacity: 0.55 },
  btnTextWhite: { color: '#FFF', fontWeight: '800', fontSize: 15 },

  bannerContainer: {
    flexDirection: 'row',
    padding: 16,
    justifyContent: 'center',
    alignItems: 'center',
    borderTopWidth: 1,
    gap: 8,
  },
  bannerInfo: { backgroundColor: '#EFF6FF', borderColor: '#BFDBFE' },
  bannerDanger: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  bannerSuccess: { backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' },
  bannerText: { fontWeight: '700', fontSize: 14, flexShrink: 1 },

  lockedCard: {
    backgroundColor: '#FFF',
    padding: 16,
    borderTopWidth: 1,
    borderColor: '#E2E8F0',
  },
  lockedHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  lockedTitle: { fontSize: 15, fontWeight: '800', color: '#15803D' },
  lockedSub: { fontSize: 13, color: '#475569', lineHeight: 19 },
  dispatchBtn: {
    flexDirection: 'row',
    backgroundColor: '#0F172A',
    paddingVertical: 14,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 10,
  },

  counterBox: {
    backgroundColor: '#FFF',
    padding: 18,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderColor: '#E2E8F0',
    elevation: 10,
  },
  counterHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  counterTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  counterRow: { flexDirection: 'row', gap: 10 },
  inputLabel: { fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 6 },
  input: {
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    marginBottom: 12,
    fontSize: 15,
    color: '#0F172A',
  },
  sendBtn: {
    backgroundColor: '#2563EB',
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 4,
  },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'flex-end' },
  modalContent: {
    backgroundColor: '#FFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    maxHeight: '85%',
  },
  modalTitle: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
  modalSub: { fontSize: 12, color: '#64748B', marginTop: 2 },
});