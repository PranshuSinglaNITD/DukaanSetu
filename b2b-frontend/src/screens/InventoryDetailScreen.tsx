import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  StyleSheet,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import apiClient from '../api/client';

type PaymentChoice = 'FULL_CASH' | 'PARTIAL' | 'FULL_UDHAAR';

interface InventoryItem {
  id: string;
  name: string;
  category?: string | null;
  buyPrice: number;
  quantity: number;
  unit: string;
  expiryDate?: string | null;
}

interface AiPriceSuggestion {
  suggestedPrice?: number;
  reasoning?: string;
  profitMarginPercent?: number | string;
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

const formatRupees = (val: number) =>
  `₹${round2(val).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export default function InventoryDetailScreen({ route, navigation }: any) {
  const item: InventoryItem | undefined = route?.params?.item;

  const [sellPrice, setSellPrice] = useState('');
  const [quantity, setQuantity] = useState('');
  const [paymentChoice, setPaymentChoice] = useState<PaymentChoice>('FULL_CASH');
  const [amountPaidInput, setAmountPaidInput] = useState('');
  const [buyerName, setBuyerName] = useState('');
  const [buyerPhone, setBuyerPhone] = useState('');

  const [aiLoading, setAiLoading] = useState(false);
  const [aiSuggestion, setAiSuggestion] = useState<AiPriceSuggestion | null>(null);
  const [selling, setSelling] = useState(false);

  if (!item) {
    return (
      <SafeAreaView style={styles.container} edges={['top']}>
        <View style={styles.fallbackCenter}>
          <Ionicons name="alert-circle-outline" size={44} color="#94A3B8" />
          <Text style={styles.fallbackText}>Inventory item not found.</Text>
          <TouchableOpacity style={styles.fallbackBtn} onPress={() => navigation.goBack()}>
            <Text style={styles.fallbackBtnText}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const isOutOfStock = item.quantity <= 0;

  // ── Live Billing & Margin Math ──
  const { currentQty, currentPrice, totalBill, paidNow, remainingDue, estimatedProfit } =
    useMemo(() => {
      const qty = parseInt(quantity, 10);
      const validQty = Number.isInteger(qty) && qty > 0 ? qty : 0;

      const price = parseFloat(sellPrice);
      const validPrice = Number.isFinite(price) && price > 0 ? round2(price) : 0;

      const bill = round2(validQty * validPrice);

      let paid = bill;
      if (paymentChoice === 'FULL_UDHAAR') {
        paid = 0;
      } else if (paymentChoice === 'PARTIAL') {
        const parsedPaid = parseFloat(amountPaidInput);
        paid = Number.isFinite(parsedPaid) && parsedPaid >= 0 ? round2(parsedPaid) : 0;
      }

      const due = round2(bill - paid);
      const profit = round2((validPrice - (Number(item.buyPrice) || 0)) * validQty);

      return {
        currentQty: validQty,
        currentPrice: validPrice,
        totalBill: bill,
        paidNow: paid,
        remainingDue: due,
        estimatedProfit: profit,
      };
    }, [quantity, sellPrice, paymentChoice, amountPaidInput, item.buyPrice]);

  const isSellingAtLoss = currentQty > 0 && currentPrice > 0 && currentPrice < item.buyPrice;

  // ── AI Smart Price Suggestion ──
  const fetchSmartPrice = async () => {
    setAiLoading(true);
    try {
      const response = await apiClient.post('/inventory/smart-price', {
        name: item.name,
        category: item.category,
        buyPrice: item.buyPrice,
        unit: item.unit,
      });

      const suggestion: AiPriceSuggestion | undefined = response.data?.data;
      if (suggestion) {
        setAiSuggestion(suggestion);
        if (suggestion.suggestedPrice !== undefined && suggestion.suggestedPrice !== null) {
          setSellPrice(String(suggestion.suggestedPrice));
        }
      }
    } catch (error: any) {
      const msg =
        error?.response?.data?.error || 'MandiBrain is currently unavailable. Try again later.';
      Alert.alert('AI Pricing Error', msg);
    } finally {
      setAiLoading(false);
    }
  };

  // ── Execute Sale API Call ──
  const submitSale = async () => {
    setSelling(true);
    try {
      const cleanPhone = buyerPhone.replace(/\D/g, '');
      const normalizedPhone =
        cleanPhone.length === 10
          ? `+91${cleanPhone}`
          : cleanPhone.length > 0
            ? buyerPhone.trim()
            : undefined;

      await apiClient.post('/inventory/sell', {
        inventoryId: item.id,
        quantitySold: currentQty,
        sellPrice: currentPrice,
        buyerName: buyerName.trim() || undefined,
        buyerPhone: normalizedPhone,
        amountPaid: paidNow,
      });

      Alert.alert(
        'Sale Recorded',
        remainingDue > 0
          ? `Collected ${formatRupees(paidNow)}. Added ${formatRupees(remainingDue)} to ${buyerName.trim()}'s Khata.`
          : `Full cash sale of ${formatRupees(totalBill)} recorded.`
      );
      navigation.goBack();
    } catch (error: any) {
      Alert.alert('Sale Failed', error?.response?.data?.error || 'Failed to record sale.');
    } finally {
      setSelling(false);
    }
  };

  // ── Client Validation + Loss Guard ──
  const handleSell = () => {
    if (isOutOfStock) {
      return Alert.alert('Out of Stock', 'No stock left for this item.');
    }
    if (currentPrice <= 0) {
      return Alert.alert('Invalid Price', 'Enter a valid selling price greater than 0.');
    }
    if (currentQty <= 0) {
      return Alert.alert('Invalid Quantity', 'Enter a valid whole-number quantity.');
    }
    if (currentQty > item.quantity) {
      return Alert.alert('Insufficient Stock', `Only ${item.quantity} ${item.unit} available.`);
    }

    if (paymentChoice === 'PARTIAL') {
      if (amountPaidInput.trim() === '') {
        return Alert.alert('Enter Advance Amount', 'Enter the advance cash paid, or select Full Cash / Full Udhaar.');
      }
      const parsedPaid = parseFloat(amountPaidInput);
      if (!Number.isFinite(parsedPaid) || parsedPaid < 0) {
        return Alert.alert('Invalid Amount Paid', 'Advance amount cannot be negative.');
      }
      if (paidNow > totalBill) {
        return Alert.alert('Amount Too High', 'Advance paid cannot exceed the total bill.');
      }
    }

    if (remainingDue > 0 && buyerName.trim().length < 2) {
      return Alert.alert(
        'Customer Name Required',
        'Enter the customer name (min 2 characters) before adding Udhaar to Khata.'
      );
    }

    if (isSellingAtLoss) {
      Alert.alert(
        'Selling Below Cost Price',
        `Your selling price (${formatRupees(currentPrice)}) is below purchase cost (${formatRupees(item.buyPrice)}). Record a loss of ${formatRupees(Math.abs(estimatedProfit))}?`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Proceed Anyway', style: 'destructive', onPress: submitSale },
        ]
      );
      return;
    }

    submitSale();
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Ionicons name="close" size={26} color="#0F172A" />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {item.name}
          </Text>
          {item.category ? <Text style={styles.headerSub}>{item.category}</Text> : null}
        </View>
        <View style={{ width: 40 }} />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          style={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Stats Row */}
          <View style={styles.statsRow}>
            <View style={styles.statBox}>
              <Text style={styles.statLabel}>Purchased At</Text>
              <Text style={styles.statValue}>{formatRupees(item.buyPrice)}</Text>
              <Text style={styles.statSub}>per {item.unit}</Text>
            </View>
            <View style={[styles.statBox, isOutOfStock && styles.statBoxDanger]}>
              <Text style={styles.statLabel}>Current Stock</Text>
              <Text style={[styles.statValue, isOutOfStock ? styles.textRed : styles.textBlue]}>
                {item.quantity}
              </Text>
              <Text style={styles.statSub}>{item.unit} available</Text>
            </View>
          </View>

          {/* AI Pricing Button */}
          <TouchableOpacity
            style={[styles.aiButton, aiLoading && styles.btnDisabled]}
            onPress={fetchSmartPrice}
            disabled={aiLoading}
            activeOpacity={0.85}
          >
            {aiLoading ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <>
                <Ionicons name="sparkles" size={18} color="#FFF" style={{ marginRight: 8 }} />
                <Text style={styles.aiButtonText}>MandiBrain: Suggest Best Price</Text>
              </>
            )}
          </TouchableOpacity>

          {/* AI Result Banner */}
          {aiSuggestion && (
            <View style={styles.aiResultBox}>
              {aiSuggestion.reasoning ? (
                <Text style={styles.aiReasoning}>"{aiSuggestion.reasoning}"</Text>
              ) : null}
              {aiSuggestion.profitMarginPercent !== undefined && (
                <View style={styles.marginPill}>
                  <Text style={styles.marginText}>
                    Suggested Margin: {aiSuggestion.profitMarginPercent}%
                  </Text>
                </View>
              )}
            </View>
          )}

          {/* Out-of-Stock Banner */}
          {isOutOfStock && (
            <View style={styles.outOfStockBanner}>
              <Ionicons name="warning-outline" size={18} color="#B91C1C" />
              <Text style={styles.outOfStockText}>
                This item is out of stock. Restock before recording new sales.
              </Text>
            </View>
          )}

          {/* Sale Form Card */}
          <View style={styles.formCard}>
            <Text style={styles.formTitle}>Record Offline Sale</Text>

            <View style={styles.row}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={styles.inputLabel}>Selling Price / {item.unit} (₹)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="0.00"
                  placeholderTextColor="#94A3B8"
                  value={sellPrice}
                  onChangeText={setSellPrice}
                  keyboardType="decimal-pad"
                  editable={!isOutOfStock}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.inputLabel}>Quantity ({item.unit})</Text>
                <TextInput
                  style={styles.input}
                  placeholder={`Max ${item.quantity}`}
                  placeholderTextColor="#94A3B8"
                  value={quantity}
                  onChangeText={(t) => setQuantity(t.replace(/\D/g, ''))}
                  keyboardType="number-pad"
                  editable={!isOutOfStock}
                />
              </View>
            </View>

            {/* Payment Mode Pills */}
            <Text style={styles.inputLabel}>Payment Settlement</Text>
            <View style={styles.modeRow}>
              {(
                [
                  { key: 'FULL_CASH', label: 'Full Cash' },
                  { key: 'PARTIAL', label: 'Partial' },
                  { key: 'FULL_UDHAAR', label: 'Full Udhaar' },
                ] as { key: PaymentChoice; label: string }[]
              ).map((opt) => {
                const active = paymentChoice === opt.key;
                return (
                  <TouchableOpacity
                    key={opt.key}
                    style={[styles.modeChip, active && styles.modeChipActive]}
                    onPress={() => {
                      setPaymentChoice(opt.key);
                      if (opt.key !== 'PARTIAL') setAmountPaidInput('');
                    }}
                  >
                    <Text style={[styles.modeChipText, active && styles.modeChipTextActive]}>
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {paymentChoice === 'PARTIAL' && (
              <>
                <Text style={styles.inputLabel}>Advance Cash Paid Upfront (₹)</Text>
                <TextInput
                  style={[styles.input, styles.highlightInput]}
                  placeholder={`Less than ${formatRupees(totalBill)}`}
                  placeholderTextColor="#94A3B8"
                  value={amountPaidInput}
                  onChangeText={setAmountPaidInput}
                  keyboardType="decimal-pad"
                />
              </>
            )}

            {/* Bill & Profit Summary Box */}
            <View style={styles.billBox}>
              <View style={styles.billRow}>
                <Text style={styles.billText}>Total Bill</Text>
                <Text style={styles.billValue}>{formatRupees(totalBill)}</Text>
              </View>
              <View style={styles.billRow}>
                <Text style={styles.billText}>Paid Now</Text>
                <Text style={[styles.billValue, styles.textGreen]}>{formatRupees(paidNow)}</Text>
              </View>
              <View style={styles.billRow}>
                <Text style={styles.billText}>Remaining Due (Khata)</Text>
                <Text
                  style={[
                    styles.billValue,
                    remainingDue > 0 ? styles.textRed : styles.textGreen,
                  ]}
                >
                  {formatRupees(Math.max(0, remainingDue))}
                </Text>
              </View>
              {currentQty > 0 && currentPrice > 0 && (
                <View style={[styles.billRow, styles.profitDivider]}>
                  <Text style={styles.billText}>
                    {isSellingAtLoss ? 'Estimated Loss' : 'Estimated Profit'}
                  </Text>
                  <Text
                    style={[
                      styles.billValue,
                      isSellingAtLoss ? styles.textRed : styles.textGreen,
                    ]}
                  >
                    {isSellingAtLoss ? '-' : '+'}
                    {formatRupees(Math.abs(estimatedProfit))}
                  </Text>
                </View>
              )}
            </View>

            {/* Customer Khata Details */}
            <Text style={styles.khataTitle}>
              Customer Details {remainingDue > 0 ? '(Required for Udhaar)' : '(Optional)'}
            </Text>
            <TextInput
              style={styles.input}
              placeholder="Customer Name (e.g. Ramesh)"
              placeholderTextColor="#94A3B8"
              value={buyerName}
              onChangeText={setBuyerName}
              autoCapitalize="words"
            />
            <TextInput
              style={styles.input}
              placeholder="Phone Number (Optional)"
              placeholderTextColor="#94A3B8"
              value={buyerPhone}
              onChangeText={setBuyerPhone}
              keyboardType="phone-pad"
            />

            <TouchableOpacity
              style={[styles.sellButton, (selling || isOutOfStock) && styles.btnDisabled]}
              onPress={handleSell}
              disabled={selling || isOutOfStock}
              activeOpacity={0.85}
            >
              {selling ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Text style={styles.sellText}>
                  {remainingDue > 0
                    ? `Confirm Sale & Add ${formatRupees(remainingDue)} to Khata`
                    : 'Confirm Cash Sale'}
                </Text>
              )}
            </TouchableOpacity>
          </View>

          <View style={{ height: 40 }} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  fallbackCenter: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  fallbackText: { fontSize: 16, color: '#64748B', marginTop: 10, marginBottom: 16 },
  fallbackBtn: { backgroundColor: '#0F172A', paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10 },
  fallbackBtnText: { color: '#FFF', fontWeight: '700' },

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
  backBtn: { width: 40, height: 40, justifyContent: 'center', alignItems: 'center' },
  headerCenter: { flex: 1, alignItems: 'center', paddingHorizontal: 8 },
  headerTitle: { fontSize: 19, fontWeight: '800', color: '#0F172A' },
  headerSub: { fontSize: 12, color: '#64748B', fontWeight: '600', marginTop: 2 },

  content: { padding: 16 },

  // Stats
  statsRow: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  statBox: {
    backgroundColor: '#FFF',
    padding: 16,
    borderRadius: 14,
    flex: 1,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  statBoxDanger: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  statLabel: { fontSize: 12, color: '#64748B', marginBottom: 4, fontWeight: '700', textTransform: 'uppercase' },
  statValue: { fontSize: 22, fontWeight: '900', color: '#0F172A' },
  statSub: { fontSize: 12, color: '#94A3B8', marginTop: 2 },

  // AI
  aiButton: {
    flexDirection: 'row',
    backgroundColor: '#7C3AED',
    paddingVertical: 14,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
  },
  aiButtonText: { color: '#FFF', fontWeight: '800', fontSize: 15 },
  aiResultBox: {
    backgroundColor: '#FFF7ED',
    padding: 14,
    borderRadius: 12,
    borderLeftWidth: 4,
    borderLeftColor: '#EA580C',
    marginBottom: 14,
  },
  aiReasoning: { fontSize: 13, color: '#1E293B', fontStyle: 'italic', marginBottom: 8, lineHeight: 19 },
  marginPill: { alignSelf: 'flex-start', backgroundColor: '#EA580C', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  marginText: { color: '#FFF', fontSize: 11, fontWeight: '800' },

  outOfStockBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    padding: 12,
    borderRadius: 10,
    marginBottom: 14,
  },
  outOfStockText: { flex: 1, fontSize: 13, fontWeight: '600', color: '#B91C1C' },

  // Form
  formCard: {
    backgroundColor: '#FFF',
    padding: 18,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  formTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A', marginBottom: 14 },
  row: { flexDirection: 'row' },
  inputLabel: { fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 6 },
  input: {
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 10,
    marginBottom: 14,
    fontSize: 15,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    color: '#0F172A',
  },
  highlightInput: { borderColor: '#2563EB', borderWidth: 1.5 },

  modeRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  modeChip: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
  },
  modeChipActive: { borderColor: '#0F172A', backgroundColor: '#0F172A' },
  modeChipText: { fontSize: 12, fontWeight: '700', color: '#475569' },
  modeChipTextActive: { color: '#FFF' },

  billBox: {
    backgroundColor: '#F8FAFC',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16,
  },
  billRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 },
  profitDivider: { marginTop: 6, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#E2E8F0' },
  billText: { fontSize: 13, color: '#475569', fontWeight: '600' },
  billValue: { fontSize: 14, fontWeight: '800', color: '#0F172A' },

  khataTitle: { fontSize: 13, fontWeight: '800', color: '#334155', marginBottom: 10 },

  sellButton: {
    backgroundColor: '#16A34A',
    paddingVertical: 15,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  btnDisabled: { opacity: 0.55 },
  sellText: { color: '#FFF', fontWeight: '800', fontSize: 15 },

  textBlue: { color: '#2563EB' },
  textGreen: { color: '#16A34A' },
  textRed: { color: '#DC2626' },
});