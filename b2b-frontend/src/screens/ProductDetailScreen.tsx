import React, { useState, useContext, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  KeyboardAvoidingView,
  Platform,
  Dimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { AuthContext } from '../context/AuthContext';
import apiClient from '../api/client';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

// Verify these route paths match products.routes.js and negotiation.routes.js
const BUY_ENDPOINT = '/products/buy';
const START_NEGOTIATION_ENDPOINT = '/negotiation/start';
const CHAT_ROOM_ENDPOINT = '/chat/room';

const SERVER_ORIGIN = (apiClient.defaults.baseURL || '').replace(/\/api\/?$/, '');

const resolveImageUrl = (uri?: string | null): string | null => {
  if (!uri) return null;
  if (/^https?:\/\//i.test(uri)) return uri;
  if (!SERVER_ORIGIN) return uri;
  return `${SERVER_ORIGIN}${uri.startsWith('/') ? '' : '/'}${uri}`;
};

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const formatRupees = (val: number) =>
  `₹${round2(val).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

interface NormalizedQualityReport {
  grade?: string;
  purity?: number;
  moisture?: string;
  foreignMatter?: number;
  damagedBroken?: number;
  observations: string[];
  priceImpact?: string;
}

// Supports both AI controller keys (mandi_grade, overall_purity_score) and seed keys (grade, purityPercent)
const normalizeQualityReport = (raw: any): NormalizedQualityReport | null => {
  if (!raw || typeof raw !== 'object') return null;

  const grade = raw.mandi_grade || raw.grade || undefined;
  const purityRaw = raw.overall_purity_score ?? raw.purityPercent;
  const purity = purityRaw !== undefined && Number.isFinite(Number(purityRaw)) ? Number(purityRaw) : undefined;

  const moistureRaw = raw.estimated_moisture ?? raw.moistureEstimatePercent;
  const moisture =
    moistureRaw !== undefined && moistureRaw !== null && String(moistureRaw).trim() !== ''
      ? String(moistureRaw).includes('%')
        ? String(moistureRaw)
        : `${moistureRaw}%`
      : undefined;

  const fmRaw = raw.foreign_matter_percentage;
  const foreignMatter = fmRaw !== undefined && Number.isFinite(Number(fmRaw)) ? Number(fmRaw) : undefined;

  const dbRaw = raw.damaged_broken_percentage;
  const damagedBroken = dbRaw !== undefined && Number.isFinite(Number(dbRaw)) ? Number(dbRaw) : undefined;

  const observations = Array.isArray(raw.visual_observations)
    ? raw.visual_observations.map(String).filter(Boolean)
    : [];

  const priceImpact = typeof raw.price_impact === 'string' && raw.price_impact.trim()
    ? raw.price_impact.trim()
    : undefined;

  if (!grade && purity === undefined && !moisture && observations.length === 0) return null;

  return { grade, purity, moisture, foreignMatter, damagedBroken, observations, priceImpact };
};

export default function ProductDetailScreen({ route, navigation }: any) {
  const { product, negotiatedPrice, negotiationId } = route?.params || {};

  // @ts-ignore
  const { user } = useContext(AuthContext);
  const currentUserId = user?.id || user?.userId;
  const buyerRole = String(user?.role || '').toUpperCase();

  const [quantity, setQuantity] = useState('1');
  const [activeImageIdx, setActiveImageIdx] = useState(0);

  // Separate loading states prevent button races
  const [buyLoading, setBuyLoading] = useState(false);
  const [offerLoading, setOfferLoading] = useState(false);
  const [chatLoading, setChatLoading] = useState(false);

  // Negotiation Modal State
  const [modalVisible, setModalVisible] = useState(false);
  const [offerPrice, setOfferPrice] = useState('');
  const [offerQty, setOfferQty] = useState('1');
  const [offerMessage, setOfferMessage] = useState('');

  if (!product) {
    return (
      <SafeAreaView style={styles.container} edges={['top']}>
        <View style={styles.fallbackCenter}>
          <Ionicons name="alert-circle-outline" size={44} color="#94a3b8" />
          <Text style={styles.fallbackText}>Product details are unavailable.</Text>
          <TouchableOpacity style={styles.fallbackBtn} onPress={() => navigation.goBack()}>
            <Text style={styles.fallbackBtnText}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const unit = product.unit || 'KG';
  const basePrice = Number(product.price) || 0;
  const displayPrice = negotiatedPrice !== undefined && negotiatedPrice !== null
    ? Number(negotiatedPrice)
    : basePrice;

  const totalStock = Number(product.stock) || 0;
  const reservedStock = Number(product.reservedStock) || 0;
  const availableStock =
    product.availableStock !== undefined
      ? Math.max(0, Number(product.availableStock))
      : Math.max(0, totalStock - reservedStock);

  const isMyOwnProduct = Boolean(currentUserId) && product.sellerId === currentUserId;
  const sellerRole = String(product.seller?.role || '').toUpperCase();
  const isFarmerBuyer = buyerRole === 'FARMER';
  const isRetailerBlockedFromFarmer = buyerRole === 'RETAILER' && sellerRole === 'FARMER';

  const expiryMs = product.expiryDate ? new Date(product.expiryDate).getTime() : NaN;
  const isExpired = !Number.isNaN(expiryMs) && expiryMs <= Date.now();
  const expiryLabel = !Number.isNaN(expiryMs)
    ? new Date(expiryMs).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : null;

  const isOutOfStock = !negotiationId && availableStock <= 0;
  const blockedReason = isMyOwnProduct
    ? 'This is your own listing. Manage stock and price from your seller tools.'
    : isExpired
      ? 'This lot has expired and can no longer be ordered.'
      : isFarmerBuyer
        ? 'Farmer accounts operate on the supply side and cannot place wholesale purchase orders.'
        : isRetailerBlockedFromFarmer
          ? 'Retailers must procure through Wholesalers rather than directly from Farmers.'
          : isOutOfStock
            ? 'All stock in this lot is currently sold or reserved for locked deals.'
            : null;

  const currentQty = useMemo(() => {
    const parsed = Number(quantity);
    return Number.isFinite(parsed) && parsed > 0 ? round2(parsed) : 0;
  }, [quantity]);

  const totalCost = round2(displayPrice * currentQty);

  const imageUrls = useMemo(
    () => (Array.isArray(product.images) ? product.images.map(resolveImageUrl).filter(Boolean) as string[] : []),
    [product.images]
  );

  const qualityReport = useMemo(
    () => normalizeQualityReport(product.aiQualityReport),
    [product.aiQualityReport]
  );

  const marketAnalysis = product.marketAnalysis;

  const offerPriceNum = Number(offerPrice);
  const offerQtyNum = Number(offerQty);
  const offerTotal =
    Number.isFinite(offerPriceNum) && offerPriceNum > 0 && Number.isFinite(offerQtyNum) && offerQtyNum > 0
      ? round2(offerPriceNum * offerQtyNum)
      : 0;
  const offerAboveAsk =
    Number.isFinite(offerPriceNum) && offerPriceNum > basePrice && basePrice > 0;

  // ==========================================
  // 1. DIRECT B2B ORDER (Creates PENDING Shipment -> Credit-Gated Dispatch)
  // ==========================================
  const handlePlaceOrder = () => {
    if (blockedReason) return;

    if (currentQty <= 0) {
      return Alert.alert('Invalid Quantity', `Enter a valid quantity in ${unit} greater than 0.`);
    }
    if (!negotiationId && currentQty > availableStock) {
      return Alert.alert(
        'Insufficient Free Stock',
        `Only ${availableStock} ${unit} is unreserved right now (${reservedStock} ${unit} locked in other deals).`
      );
    }

    Alert.alert(
      'Place B2B Order',
      `Order ${currentQty} ${unit} of ${product.name} at ${formatRupees(displayPrice)}/${unit}?\n\nEstimated Total: ${formatRupees(totalCost)}\n\nPayment is settled via your B2B Khata after the seller runs the credit check, dispatches the truck, and you confirm delivery.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Place Order',
          onPress: async () => {
            setBuyLoading(true);
            try {
              const res = await apiClient.post(BUY_ENDPOINT, {
                productId: product.id,
                quantity: currentQty,
                ...(negotiationId ? { negotiationId } : {}),
              });

              Alert.alert(
                'Order Placed',
                res.data?.message ||
                  'Order created! Track dispatch and weighbridge status from your Purchases tab.',
                [{ text: 'OK', onPress: () => navigation.navigate('Landing') }]
              );
            } catch (error: any) {
              const status = error?.response?.status;
              const data = error?.response?.data;

              if (status === 409 && data?.shipmentId) {
                Alert.alert(
                  'Order Already Exists',
                  'A shipment has already been created for this deal. Check your Purchases tab to track it.'
                );
              } else {
                Alert.alert('Order Failed', data?.error || 'Could not place order.');
              }
            } finally {
              setBuyLoading(false);
            }
          },
        },
      ]
    );
  };

  // ==========================================
  // 2. NEGOTIATION FLOW (Includes Quantity + 409 Existing Thread Redirect)
  // ==========================================
  const openNegotiationModal = () => {
    setOfferPrice('');
    setOfferQty(currentQty > 0 && currentQty <= availableStock ? String(currentQty) : '1');
    setOfferMessage('');
    setModalVisible(true);
  };

  const handleStartNegotiation = async () => {
    const pNum = Number(offerPrice);
    const qNum = Number(offerQty);

    if (!Number.isFinite(pNum) || pNum <= 0) {
      return Alert.alert('Invalid Offer Price', 'Enter a positive price per unit.');
    }
    if (!Number.isFinite(qNum) || qNum <= 0) {
      return Alert.alert('Invalid Quantity', `Enter a positive quantity in ${unit}.`);
    }
    if (qNum > availableStock) {
      return Alert.alert(
        'Exceeds Available Stock',
        `Only ${availableStock} ${unit} is available for negotiation.`
      );
    }

    setOfferLoading(true);
    try {
      const res = await apiClient.post(START_NEGOTIATION_ENDPOINT, {
        sellerId: product.sellerId,
        productId: product.id,
        offerPrice: round2(pNum),
        quantity: round2(qNum),
        message:
          offerMessage.trim() ||
          `Hi, I'd like ${qNum} ${unit} of ${product.name} at ₹${round2(pNum)}/${unit}. Can we lock this?`,
      });

      const createdNegId: string | undefined = res.data?.data?.id;
      setModalVisible(false);

      if (createdNegId) {
        Alert.alert('Offer Sent', 'Negotiation thread started!', [
          {
            text: 'Open Thread',
            onPress: () =>
              navigation.navigate('NegotiationDetail', { negotiationId: createdNegId }),
          },
          { text: 'Stay Here', style: 'cancel' },
        ]);
      } else {
        Alert.alert('Offer Sent', 'Negotiation thread created! Manage it from your Inbox.', [
          { text: 'OK', onPress: () => navigation.navigate('Landing') },
        ]);
      }
    } catch (error: any) {
      const status = error?.response?.status;
      const data = error?.response?.data;
      const existingNegId: string | undefined = data?.negotiationId || data?.data?.id;

      if (status === 409 && existingNegId) {
        setModalVisible(false);
        Alert.alert(
          'Active Negotiation Exists',
          data?.error || 'You already have an active thread for this lot.',
          [
            {
              text: 'Open Thread',
              onPress: () =>
                navigation.navigate('NegotiationDetail', { negotiationId: existingNegId }),
            },
            { text: 'Cancel', style: 'cancel' },
          ]
        );
      } else {
        Alert.alert('Failed', data?.error || 'Error starting negotiation.');
      }
    } finally {
      setOfferLoading(false);
    }
  };

  // ==========================================
  // 3. SECURE CHAT FLOW
  // ==========================================
  const handleMessageSeller = async () => {
    setChatLoading(true);
    try {
      const response = await apiClient.post(CHAT_ROOM_ENDPOINT, {
        sellerId: product.sellerId,
        productId: product.id,
      });

      const roomId: string | undefined = response.data?.data?.id;
      if (!roomId) {
        throw new Error('Chat room ID missing in response.');
      }

      navigation.navigate('ChatScreen', {
        roomId,
        currentUserId,
      });
    } catch (error: any) {
      Alert.alert(
        'Chat Error',
        error?.response?.data?.error || 'Failed to initialize secure chat.'
      );
    } finally {
      setChatLoading(false);
    }
  };

  const sellerDisplayName =
    product.seller?.businessName || product.seller?.name || 'Verified Merchant';

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color="#0f172a" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Lot Details</Text>
        <View style={{ width: 40 }} />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          style={styles.scrollContainer}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Multi-Image Banner */}
          <View style={styles.imageGalleryWrap}>
            {imageUrls.length > 0 ? (
              <>
                <ScrollView
                  horizontal
                  pagingEnabled
                  showsHorizontalScrollIndicator={false}
                  onMomentumScrollEnd={(e) => {
                    const idx = Math.round(e.nativeEvent.contentOffset.x / SCREEN_WIDTH);
                    setActiveImageIdx(idx);
                  }}
                >
                  {imageUrls.map((uri, idx) => (
                    <Image
                      key={`${uri}-${idx}`}
                      source={{ uri }}
                      style={styles.bannerImage}
                      resizeMode="cover"
                    />
                  ))}
                </ScrollView>
                {imageUrls.length > 1 && (
                  <View style={styles.imageCountBadge}>
                    <Text style={styles.imageCountText}>
                      {activeImageIdx + 1} / {imageUrls.length}
                    </Text>
                  </View>
                )}
              </>
            ) : (
              <View style={styles.fallbackBanner}>
                <MaterialCommunityIcons name="sack" size={64} color="#94a3b8" />
              </View>
            )}
          </View>

          <View style={styles.contentContainer}>
            {/* Title + Category */}
            <View style={styles.rowJustify}>
              <Text style={styles.productName}>{product.name}</Text>
              <View style={styles.categoryBadge}>
                <Text style={styles.categoryText}>{product.category}</Text>
              </View>
            </View>

            {/* Location + Expiry Meta */}
            <View style={styles.metaRow}>
              <View style={styles.metaChip}>
                <Ionicons name="location-outline" size={14} color="#ea580c" />
                <Text style={styles.metaChipText}>
                  {product.mandiName || product.seller?.city || 'Local Mandi Hub'}
                </Text>
              </View>

              {expiryLabel && (
                <View style={[styles.metaChip, isExpired && styles.metaChipDanger]}>
                  <Ionicons
                    name="calendar-outline"
                    size={14}
                    color={isExpired ? '#dc2626' : '#475569'}
                  />
                  <Text style={[styles.metaChipText, isExpired && styles.metaChipDangerText]}>
                    {isExpired ? `Expired ${expiryLabel}` : `Valid till ${expiryLabel}`}
                  </Text>
                </View>
              )}
            </View>

            {product.description ? (
              <Text style={styles.descriptionText}>{product.description}</Text>
            ) : null}

            <View style={styles.divider} />

            {/* Pricing & Real Stock Breakdown */}
            <View style={styles.metricsBox}>
              <View style={styles.metricCol}>
                <Text style={[styles.metricLabel, negotiatedPrice && styles.textGreen]}>
                  {negotiatedPrice ? 'Locked Negotiated Rate' : 'Mandi Asking Rate'}
                </Text>
                <Text style={styles.metricPrice}>
                  {formatRupees(displayPrice)}
                  <Text style={styles.unitLabel}> / {unit}</Text>
                </Text>
                {marketAnalysis?.displayMessage && !negotiatedPrice && (
                  <View
                    style={[
                      styles.marketTag,
                      { backgroundColor: marketAnalysis.isExpensive ? '#fee2e2' : '#d1fae5' },
                    ]}
                  >
                    <Text
                      style={[
                        styles.marketTagText,
                        { color: marketAnalysis.isExpensive ? '#b91c1c' : '#047857' },
                      ]}
                    >
                      {marketAnalysis.displayMessage}
                    </Text>
                  </View>
                )}
              </View>

              <View style={styles.metricColRight}>
                <Text style={styles.metricLabel}>Free Stock</Text>
                <Text
                  style={[
                    styles.metricStock,
                    availableStock <= 0 ? styles.textRed : styles.textGreen,
                  ]}
                >
                  {availableStock.toLocaleString('en-IN')} {unit}
                </Text>
                {reservedStock > 0 && (
                  <Text style={styles.reservedSub}>
                    {reservedStock.toLocaleString('en-IN')} {unit} reserved ({totalStock} total)
                  </Text>
                )}
              </View>
            </View>

            {/* AI Quality Certificate Breakdown */}
            {qualityReport && (
              <>
                <Text style={styles.sectionTitle}>AI Grain Quality Report</Text>
                <View style={styles.certCard}>
                  <View style={styles.certHeader}>
                    <View style={styles.certTitleRow}>
                      <Ionicons name="shield-checkmark" size={18} color="#059669" />
                      <Text style={styles.certTitle}>
                        {qualityReport.grade || 'Inspected Lot'}
                      </Text>
                    </View>
                    {qualityReport.purity !== undefined && (
                      <View style={styles.certScoreBadge}>
                        <Text style={styles.certScoreText}>{qualityReport.purity}% Pure</Text>
                      </View>
                    )}
                  </View>

                  <View style={styles.certMetricsRow}>
                    {qualityReport.moisture && (
                      <View style={styles.certMetric}>
                        <Text style={styles.certMetricLabel}>Moisture</Text>
                        <Text style={styles.certMetricVal}>{qualityReport.moisture}</Text>
                      </View>
                    )}
                    {qualityReport.foreignMatter !== undefined && (
                      <View style={styles.certMetric}>
                        <Text style={styles.certMetricLabel}>Foreign Matter</Text>
                        <Text style={styles.certMetricVal}>{qualityReport.foreignMatter}%</Text>
                      </View>
                    )}
                    {qualityReport.damagedBroken !== undefined && (
                      <View style={styles.certMetric}>
                        <Text style={styles.certMetricLabel}>Damaged / Broken</Text>
                        <Text style={styles.certMetricVal}>{qualityReport.damagedBroken}%</Text>
                      </View>
                    )}
                  </View>

                  {qualityReport.observations.length > 0 && (
                    <View style={styles.certObsList}>
                      {qualityReport.observations.map((obs, idx) => (
                        <Text key={idx} style={styles.certObsItem}>
                          • {obs}
                        </Text>
                      ))}
                    </View>
                  )}

                  {qualityReport.priceImpact && (
                    <Text style={styles.certPriceImpact}>
                      Pricing note: {qualityReport.priceImpact}
                    </Text>
                  )}
                </View>
              </>
            )}

            {/* Seller Profile */}
            <Text style={styles.sectionTitle}>Seller Profile</Text>
            <View style={styles.sellerCard}>
              <View style={styles.avatarFrame}>
                <Text style={styles.avatarLetter}>
                  {sellerDisplayName.charAt(0).toUpperCase()}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.sellerName} numberOfLines={1}>
                  {sellerDisplayName}
                </Text>
                <Text style={styles.sellerBusiness} numberOfLines={1}>
                  {product.seller?.name || 'Verified Seller'}
                  {product.seller?.city ? ` • ${product.seller.city}` : ''}
                  {product.seller?.averageRating > 0
                    ? ` • ★ ${Number(product.seller.averageRating).toFixed(1)}`
                    : ''}
                </Text>
                {product.seller?.phone ? (
                  <Text style={styles.sellerContact}>{product.seller.phone}</Text>
                ) : null}
              </View>

              {!isMyOwnProduct && (
                <TouchableOpacity
                  style={styles.chatIconButton}
                  onPress={handleMessageSeller}
                  disabled={chatLoading}
                >
                  {chatLoading ? (
                    <ActivityIndicator color="#1d4ed8" size="small" />
                  ) : (
                    <>
                      <Ionicons name="chatbubble-ellipses-outline" size={20} color="#1d4ed8" />
                      <Text style={styles.chatIconText}>Chat</Text>
                    </>
                  )}
                </TouchableOpacity>
              )}
            </View>

            {/* Blocked / Role / Stock Banner */}
            {blockedReason ? (
              <View
                style={[
                  styles.warnBanner,
                  isMyOwnProduct && styles.infoBanner,
                ]}
              >
                <Ionicons
                  name={isMyOwnProduct ? 'information-circle-outline' : 'alert-circle-outline'}
                  size={20}
                  color={isMyOwnProduct ? '#1d4ed8' : '#b45309'}
                />
                <Text
                  style={[
                    styles.warnBannerText,
                    isMyOwnProduct && styles.infoBannerText,
                  ]}
                >
                  {blockedReason}
                </Text>
              </View>
            ) : (
              <>
                {/* B2B Order Configuration */}
                <Text style={styles.sectionTitle}>Configure Order Volume</Text>
                <View style={styles.orderCard}>
                  <View style={styles.quantityInputWrapper}>
                    <TextInput
                      style={styles.quantityInput}
                      keyboardType="decimal-pad"
                      value={quantity}
                      onChangeText={setQuantity}
                      placeholder={
                        negotiationId
                          ? `Quantity in ${unit}`
                          : `Max ${availableStock} ${unit}`
                      }
                      placeholderTextColor="#94a3b8"
                    />
                    <Text style={styles.inputUnitAppend}>{unit}</Text>
                  </View>

                  <View style={styles.billBreakdown}>
                    <View style={styles.breakdownRow}>
                      <Text style={styles.breakdownLabel}>Goods Total</Text>
                      <Text style={styles.breakdownValue}>{formatRupees(totalCost)}</Text>
                    </View>
                    <View style={styles.breakdownRow}>
                      <Text style={styles.breakdownLabel}>Settlement</Text>
                      <Text style={[styles.breakdownValue, styles.textBlue]}>
                        B2B Khata (Credit-Gated)
                      </Text>
                    </View>
                  </View>

                  <View style={styles.khataNoticeBox}>
                    <Ionicons name="shield-outline" size={16} color="#1e40af" />
                    <Text style={styles.khataNoticeText}>
                      No upfront gateway charge. Freight is added when the seller dispatches, the
                      quality snapshot freezes onto the shipment, and your Khata invoice finalizes
                      after weighbridge confirmation.
                    </Text>
                  </View>
                </View>

                {/* Primary CTAs */}
                <View style={styles.ctaGrid}>
                  {!negotiationId && (
                    <TouchableOpacity
                      style={[
                        styles.negotiateButton,
                        (buyLoading || offerLoading) && styles.btnDisabled,
                      ]}
                      onPress={openNegotiationModal}
                      disabled={buyLoading || offerLoading}
                    >
                      <MaterialCommunityIcons
                        name="handshake-outline"
                        size={20}
                        color="#ea580c"
                        style={{ marginRight: 6 }}
                      />
                      <Text style={styles.negotiateButtonText}>Make Offer</Text>
                    </TouchableOpacity>
                  )}

                  <TouchableOpacity
                    style={[
                      styles.buyButton,
                      (buyLoading || offerLoading) && styles.btnDisabled,
                    ]}
                    onPress={handlePlaceOrder}
                    disabled={buyLoading || offerLoading}
                  >
                    {buyLoading ? (
                      <ActivityIndicator color="#fff" />
                    ) : (
                      <>
                        <Ionicons name="cart-outline" size={20} color="#fff" style={{ marginRight: 6 }} />
                        <Text style={styles.buyButtonText}>
                          {negotiationId ? 'Confirm Deal Order' : 'Place B2B Order'}
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>
                </View>
              </>
            )}

            <View style={{ height: 32 }} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Start Negotiation Modal */}
      <Modal
        animationType="slide"
        transparent
        visible={modalVisible}
        onRequestClose={() => setModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalOverlay}
        >
          <View style={styles.modalPanel}>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={styles.modalHeaderTitle}>Start Negotiation</Text>
                  <Text style={styles.modalHeaderSub} numberOfLines={1}>
                    {product.name} • Asking {formatRupees(basePrice)}/{unit} • {availableStock} {unit} free
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setModalVisible(false)}>
                  <Ionicons name="close-circle" size={28} color="#94a3b8" />
                </TouchableOpacity>
              </View>

              <View style={styles.twoColRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.modalLabel}>Target Price / {unit} (₹)</Text>
                  <View style={styles.priceInputRow}>
                    <Text style={styles.currencySymbol}>₹</Text>
                    <TextInput
                      style={styles.modalPriceInput}
                      keyboardType="decimal-pad"
                      placeholder={String(basePrice)}
                      placeholderTextColor="#94a3b8"
                      value={offerPrice}
                      onChangeText={setOfferPrice}
                    />
                  </View>
                </View>

                <View style={{ flex: 1 }}>
                  <Text style={styles.modalLabel}>Quantity ({unit})</Text>
                  <View style={styles.priceInputRow}>
                    <TextInput
                      style={styles.modalQtyInput}
                      keyboardType="decimal-pad"
                      placeholder={`Max ${availableStock}`}
                      placeholderTextColor="#94a3b8"
                      value={offerQty}
                      onChangeText={setOfferQty}
                    />
                  </View>
                </View>
              </View>

              {offerAboveAsk && (
                <Text style={styles.offerWarnText}>
                  Note: Your offer is above the listed rate of {formatRupees(basePrice)}/{unit}.
                </Text>
              )}

              <View style={styles.offerTotalBox}>
                <Text style={styles.offerTotalLabel}>Proposed Deal Total</Text>
                <Text style={styles.offerTotalVal}>{formatRupees(offerTotal)}</Text>
              </View>

              <Text style={styles.modalLabel}>Message to Seller (Optional)</Text>
              <TextInput
                style={styles.modalMessageInput}
                multiline
                numberOfLines={3}
                placeholder="e.g. Ready to lift this lot tomorrow from Karnal mandi if we agree on rate."
                placeholderTextColor="#94a3b8"
                value={offerMessage}
                onChangeText={setOfferMessage}
              />

              <TouchableOpacity
                style={[styles.transmitOfferBtn, offerLoading && styles.btnDisabled]}
                onPress={handleStartNegotiation}
                disabled={offerLoading}
              >
                {offerLoading ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.transmitOfferBtnText}>
                    Send Offer ({formatRupees(offerTotal)})
                  </Text>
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
  container: { flex: 1, backgroundColor: '#f8fafc' },
  fallbackCenter: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 10 },
  fallbackText: { fontSize: 15, color: '#64748b' },
  fallbackBtn: { backgroundColor: '#0f172a', paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10 },
  fallbackBtnText: { color: '#fff', fontWeight: '700' },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  backBtn: { width: 40, height: 40, justifyContent: 'center' },
  headerTitle: { fontSize: 18, fontWeight: '800', color: '#0f172a' },

  scrollContainer: { flex: 1 },
  imageGalleryWrap: { position: 'relative', width: SCREEN_WIDTH, height: 240, backgroundColor: '#e2e8f0' },
  bannerImage: { width: SCREEN_WIDTH, height: 240 },
  imageCountBadge: {
    position: 'absolute',
    bottom: 28,
    right: 16,
    backgroundColor: 'rgba(15,23,42,0.7)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  imageCountText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  fallbackBanner: { width: '100%', height: 240, backgroundColor: '#e2e8f0', justifyContent: 'center', alignItems: 'center' },

  contentContainer: {
    padding: 18,
    backgroundColor: '#fff',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    marginTop: -20,
    minHeight: 540,
  },
  rowJustify: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 },
  productName: { fontSize: 22, fontWeight: '900', color: '#0f172a', flex: 1 },
  categoryBadge: { backgroundColor: '#ecfdf5', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 },
  categoryText: { color: '#047857', fontSize: 11, fontWeight: '800', textTransform: 'uppercase' },

  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },
  metaChipDanger: { backgroundColor: '#fef2f2', borderColor: '#fecaca' },
  metaChipText: { fontSize: 12, color: '#475569', fontWeight: '600' },
  metaChipDangerText: { color: '#dc2626' },

  descriptionText: { fontSize: 13, color: '#475569', lineHeight: 20, marginTop: 12 },
  divider: { height: 1, backgroundColor: '#f1f5f9', marginVertical: 16 },

  metricsBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 15,
    borderRadius: 14,
  },
  metricCol: { flex: 1, paddingRight: 10 },
  metricColRight: { alignItems: 'flex-end' },
  metricLabel: { fontSize: 11, color: '#64748b', fontWeight: '700', textTransform: 'uppercase' },
  metricPrice: { fontSize: 24, fontWeight: '900', color: '#0f172a', marginTop: 4 },
  unitLabel: { fontSize: 13, color: '#64748b', fontWeight: '600' },
  metricStock: { fontSize: 19, fontWeight: '800', marginTop: 4 },
  reservedSub: { fontSize: 11, color: '#b45309', fontWeight: '600', marginTop: 3 },
  marketTag: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, marginTop: 6 },
  marketTagText: { fontSize: 11, fontWeight: '700' },

  sectionTitle: { fontSize: 15, fontWeight: '800', color: '#0f172a', marginTop: 22, marginBottom: 10 },

  // AI Quality Certificate
  certCard: {
    backgroundColor: '#f0fdf4',
    borderWidth: 1,
    borderColor: '#bbf7d0',
    borderRadius: 14,
    padding: 14,
  },
  certHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  certTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 },
  certTitle: { fontSize: 15, fontWeight: '800', color: '#166534' },
  certScoreBadge: { backgroundColor: '#15803d', paddingHorizontal: 9, paddingVertical: 3, borderRadius: 8 },
  certScoreText: { color: '#fff', fontSize: 11, fontWeight: '800' },
  certMetricsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 8 },
  certMetric: { minWidth: 85 },
  certMetricLabel: { fontSize: 10, fontWeight: '700', color: '#15803d', textTransform: 'uppercase' },
  certMetricVal: { fontSize: 14, fontWeight: '800', color: '#0f172a', marginTop: 2 },
  certObsList: { marginTop: 4, gap: 3 },
  certObsItem: { fontSize: 12, color: '#166534', lineHeight: 17 },
  certPriceImpact: { fontSize: 12, fontWeight: '700', color: '#065f46', marginTop: 8 },

  // Seller
  sellerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  avatarFrame: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#dbeafe',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  avatarLetter: { color: '#1d4ed8', fontSize: 20, fontWeight: '900' },
  sellerName: { fontSize: 15, fontWeight: '800', color: '#0f172a' },
  sellerBusiness: { fontSize: 12, color: '#64748b', marginTop: 2, fontWeight: '500' },
  sellerContact: { fontSize: 12, color: '#1d4ed8', marginTop: 3, fontWeight: '600' },
  chatIconButton: {
    backgroundColor: '#eff6ff',
    borderWidth: 1,
    borderColor: '#bfdbfe',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 10,
    minWidth: 58,
  },
  chatIconText: { color: '#1d4ed8', fontSize: 11, fontWeight: '800', marginTop: 2 },

  // Order Config
  orderCard: {
    backgroundColor: '#f8fafc',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 14,
  },
  quantityInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    paddingHorizontal: 12,
    marginBottom: 12,
  },
  quantityInput: { flex: 1, height: 48, fontSize: 16, color: '#0f172a', fontWeight: '700' },
  inputUnitAppend: { fontSize: 14, fontWeight: '700', color: '#64748b' },
  billBreakdown: { gap: 6, marginBottom: 10 },
  breakdownRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  breakdownLabel: { fontSize: 13, color: '#475569', fontWeight: '600' },
  breakdownValue: { fontSize: 14, fontWeight: '800', color: '#0f172a' },
  khataNoticeBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#eff6ff',
    borderWidth: 1,
    borderColor: '#bfdbfe',
    borderRadius: 10,
    padding: 10,
  },
  khataNoticeText: { flex: 1, fontSize: 11, color: '#1e40af', lineHeight: 16, fontWeight: '600' },

  // Banners
  warnBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#fffbeb',
    borderWidth: 1,
    borderColor: '#fde68a',
    padding: 14,
    borderRadius: 12,
    marginTop: 22,
  },
  warnBannerText: { flex: 1, fontSize: 13, color: '#92400e', fontWeight: '700', lineHeight: 18 },
  infoBanner: { backgroundColor: '#eff6ff', borderColor: '#bfdbfe' },
  infoBannerText: { color: '#1e40af' },

  // CTAs
  ctaGrid: { flexDirection: 'row', gap: 10, marginTop: 18 },
  negotiateButton: {
    flex: 1,
    flexDirection: 'row',
    height: 52,
    borderColor: '#ea580c',
    borderWidth: 1.5,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#fff7ed',
  },
  negotiateButtonText: { color: '#ea580c', fontSize: 15, fontWeight: '800' },
  buyButton: {
    flex: 1,
    flexDirection: 'row',
    height: 52,
    backgroundColor: '#16a34a',
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  buyButtonText: { color: '#fff', fontSize: 15, fontWeight: '800' },
  btnDisabled: { opacity: 0.55 },

  textGreen: { color: '#15803d' },
  textRed: { color: '#dc2626' },
  textBlue: { color: '#1d4ed8' },

  // Modal
  modalOverlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'flex-end' },
  modalPanel: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    maxHeight: '85%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
    paddingBottom: 10,
  },
  modalHeaderTitle: { fontSize: 18, fontWeight: '800', color: '#0f172a' },
  modalHeaderSub: { fontSize: 12, color: '#64748b', marginTop: 2 },
  twoColRow: { flexDirection: 'row', gap: 10 },
  modalLabel: { fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 6, marginTop: 10 },
  priceInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    borderRadius: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#cbd5e1',
  },
  currencySymbol: { fontSize: 16, fontWeight: '700', color: '#64748b', marginRight: 5 },
  modalPriceInput: { flex: 1, height: 48, fontSize: 16, color: '#0f172a', fontWeight: '700' },
  modalQtyInput: { flex: 1, height: 48, fontSize: 16, color: '#0f172a', fontWeight: '700' },
  offerWarnText: { fontSize: 11, color: '#b45309', fontWeight: '600', marginTop: 6 },
  offerTotalBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 12,
  },
  offerTotalLabel: { fontSize: 12, fontWeight: '700', color: '#475569' },
  offerTotalVal: { fontSize: 16, fontWeight: '900', color: '#0f172a' },
  modalMessageInput: {
    backgroundColor: '#f8fafc',
    borderRadius: 10,
    padding: 12,
    minHeight: 76,
    fontSize: 14,
    color: '#0f172a',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    textAlignVertical: 'top',
  },
  transmitOfferBtn: {
    backgroundColor: '#ea580c',
    height: 52,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 18,
    marginBottom: 10,
  },
  transmitOfferBtnText: { color: '#fff', fontSize: 15, fontWeight: '800' },
});