import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import apiClient from '../api/client';

type RoleContext = 'BUYER_TO_SELLER' | 'SELLER_TO_BUYER';

interface ReviewFormParams {
  revieweeId?: string;
  revieweeName?: string;
  shipmentId?: string;
  productName?: string;
  roleContext?: RoleContext;
  initialRating?: number;
  initialFeedback?: string;
}

const MAX_FEEDBACK_LENGTH = 1000;

const RATING_LABELS: Record<number, { label: string; color: string }> = {
  5: { label: 'Excellent — Verified Reliable Partner', color: '#059669' },
  4: { label: 'Good — Smooth B2B Trade', color: '#0D9488' },
  3: { label: 'Average — Minor Friction', color: '#D97706' },
  2: { label: 'Poor — Operational / Quality Issues', color: '#EA580C' },
  1: { label: 'Unreliable — High Trade Risk', color: '#DC2626' },
};

const TAG_SETS: Record<RoleContext, { positive: string[]; negative: string[] }> = {
  BUYER_TO_SELLER: {
    positive: [
      'Accurate Weight',
      'Quality Matched Cert',
      'On-Time Dispatch',
      'Intact Sacks / Packaging',
      'Transparent Pricing',
    ],
    negative: [
      'Weight Shortage',
      'Quality Mismatch',
      'Delayed Dispatch',
      'Damaged Bags',
    ],
  },
  SELLER_TO_BUYER: {
    positive: [
      'On-Time Khata Payment',
      'Fair Weighbridge Check',
      'Fast Unloading',
      'Clear Communication',
    ],
    negative: [
      'Delayed Payment',
      'Unfair Weight Cut',
      'Unloading Delay',
      'Payment Dispute',
    ],
  },
};

export default function ReviewForm({ route, navigation }: any) {
  const params: ReviewFormParams = route?.params || {};
  const {
    revieweeId,
    revieweeName = 'Trade Partner',
    shipmentId,
    productName,
    roleContext = 'BUYER_TO_SELLER',
    initialRating = 0,
    initialFeedback = '',
  } = params;

  const [rating, setRating] = useState<number>(
    Number.isInteger(initialRating) && initialRating >= 1 && initialRating <= 5 ? initialRating : 0
  );
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<string>(initialFeedback);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const isSellerRatingBuyer = roleContext === 'SELLER_TO_BUYER';
  const tagOptions = TAG_SETS[roleContext] || TAG_SETS.BUYER_TO_SELLER;

  const composedFeedback = useMemo(() => {
    const trimmed = feedback.trim();
    if (selectedTags.length === 0) return trimmed;
    const tagPrefix = `[${selectedTags.join(' • ')}]`;
    return trimmed ? `${tagPrefix} ${trimmed}` : tagPrefix;
  }, [selectedTags, feedback]);

  const remainingChars = MAX_FEEDBACK_LENGTH - composedFeedback.length;

  const exitScreen = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.navigate('Landing');
    }
  };

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  if (!revieweeId) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.fallbackCenter}>
          <Ionicons name="alert-circle-outline" size={44} color="#94A3B8" />
          <Text style={styles.fallbackTitle}>Trade Partner Missing</Text>
          <Text style={styles.fallbackSub}>
            Cannot open review form without a verified counterparty reference.
          </Text>
          <TouchableOpacity style={styles.fallbackBtn} onPress={exitScreen}>
            <Text style={styles.fallbackBtnText}>Return</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const handleSubmit = async () => {
    if (rating < 1 || rating > 5) {
      return Alert.alert('Rating Required', 'Select a rating between 1 and 5 stars.');
    }
    if (composedFeedback.length > MAX_FEEDBACK_LENGTH) {
      return Alert.alert(
        'Feedback Too Long',
        `Keep your combined tags and notes within ${MAX_FEEDBACK_LENGTH} characters.`
      );
    }

    setIsSubmitting(true);
    try {
      const payload: Record<string, any> = {
        revieweeId,
        rating,
        ...(composedFeedback ? { feedback: composedFeedback } : {}),
        ...(shipmentId ? { shipmentId } : {}),
      };

      const res = await apiClient.post('/reviews/submit', payload);

      if (res.data?.status === 'success') {
        const newAvg = res.data?.stats?.averageRating;
        const summaryLine =
          newAvg !== undefined
            ? `${revieweeName}'s verified trade score is now ${Number(newAvg).toFixed(1)}★.`
            : 'Your verified trade rating has been recorded.';

        Alert.alert('Review Recorded', summaryLine, [
          { text: 'Done', onPress: exitScreen },
        ]);
      } else {
        Alert.alert('Submission Error', res.data?.error || 'Could not record review.');
      }
    } catch (error: any) {
      const serverMsg =
        error?.response?.data?.error ||
        error?.response?.data?.message ||
        error?.message ||
        'Failed to submit review.';
      Alert.alert('Unable to Submit Review', serverMsg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const activeRatingMeta = RATING_LABELS[rating];

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />

      {/* Top Bar */}
      <View style={styles.topBar}>
        <TouchableOpacity style={styles.iconBtn} onPress={exitScreen}>
          <Ionicons name="close" size={22} color="#0F172A" />
        </TouchableOpacity>
        <Text style={styles.topBarTitle}>Verified Trade Review</Text>
        <View style={styles.iconBtn} />
      </View>

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Institutional Verified Trade Banner */}
          <View style={styles.contextCard}>
            <View style={styles.verifiedPill}>
              <MaterialCommunityIcons name="shield-check-outline" size={14} color="#34D399" />
              <Text style={styles.verifiedPillText}>
                {shipmentId ? 'VERIFIED DELIVERED SHIPMENT' : 'VERIFIED TRADE COUNTERPARTY'}
              </Text>
            </View>

            <Text style={styles.partyName} numberOfLines={2}>
              {revieweeName}
            </Text>
            <Text style={styles.contextSub}>
              {isSellerRatingBuyer
                ? 'Rate payment reliability, unloading speed, and weighbridge fairness.'
                : 'Rate grain quality against listing, weighbridge accuracy, and dispatch.'}
            </Text>

            {productName ? (
              <View style={styles.lotChip}>
                <MaterialCommunityIcons name="grain" size={13} color="#CBD5E1" />
                <Text style={styles.lotChipText} numberOfLines={1}>
                  Lot: {productName}
                </Text>
              </View>
            ) : null}
          </View>

          {/* Star Selector Card */}
          <View style={styles.sectionCard}>
            <Text style={styles.sectionLabel}>OVERALL TRADE RATING</Text>
            <View style={styles.starContainer}>
              {[1, 2, 3, 4, 5].map((star) => (
                <TouchableOpacity
                  key={star}
                  onPress={() => setRating(star)}
                  activeOpacity={0.7}
                  style={styles.starTouch}
                >
                  <Ionicons
                    name={rating >= star ? 'star' : 'star-outline'}
                    size={40}
                    color={rating >= star ? '#F59E0B' : '#CBD5E1'}
                  />
                </TouchableOpacity>
              ))}
            </View>
            <Text
              style={[
                styles.ratingLabel,
                { color: activeRatingMeta ? activeRatingMeta.color : '#64748B' },
              ]}
            >
              {activeRatingMeta ? activeRatingMeta.label : 'Tap a star to score this trade'}
            </Text>
          </View>

          {/* Structured Mandi Quick-Tags */}
          <View style={styles.sectionCard}>
            <Text style={styles.sectionLabel}>WHAT STOOD OUT? (OPTIONAL)</Text>

            <Text style={styles.tagGroupTitle}>Strengths</Text>
            <View style={styles.tagWrap}>
              {tagOptions.positive.map((tag) => {
                const active = selectedTags.includes(tag);
                return (
                  <TouchableOpacity
                    key={tag}
                    style={[styles.tagChip, active && styles.tagChipPositive]}
                    onPress={() => toggleTag(tag)}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.tagText, active && styles.tagTextPositive]}>
                      {tag}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={[styles.tagGroupTitle, { marginTop: 12 }]}>Issues Flagged</Text>
            <View style={styles.tagWrap}>
              {tagOptions.negative.map((tag) => {
                const active = selectedTags.includes(tag);
                return (
                  <TouchableOpacity
                    key={tag}
                    style={[styles.tagChip, active && styles.tagChipNegative]}
                    onPress={() => toggleTag(tag)}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.tagText, active && styles.tagTextNegative]}>
                      {tag}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* Written Notes */}
          <View style={styles.sectionCard}>
            <View style={styles.labelRow}>
              <Text style={styles.sectionLabel}>WRITTEN FEEDBACK (OPTIONAL)</Text>
              <Text
                style={[styles.charCounter, remainingChars < 0 && { color: '#DC2626' }]}
              >
                {composedFeedback.length}/{MAX_FEEDBACK_LENGTH}
              </Text>
            </View>
            <TextInput
              style={styles.textInput}
              placeholder={
                isSellerRatingBuyer
                  ? 'e.g., Settled Khata within 7 days, smooth unloading at buyer yard.'
                  : 'e.g., Wheat moisture matched AI report, weighbridge difference under 5 kg.'
              }
              placeholderTextColor="#94A3B8"
              multiline
              numberOfLines={4}
              value={feedback}
              onChangeText={setFeedback}
              textAlignVertical="top"
            />
            <Text style={styles.upsertNote}>
              Submitting updates your verified rating for this counterparty and recalculates their district trust score.
            </Text>
          </View>
        </ScrollView>

        {/* Pinned Footer Actions */}
        <View style={styles.footer}>
          <TouchableOpacity
            style={[
              styles.submitBtn,
              (rating === 0 || isSubmitting || remainingChars < 0) && styles.submitBtnDisabled,
            ]}
            onPress={handleSubmit}
            disabled={rating === 0 || isSubmitting || remainingChars < 0}
            activeOpacity={0.85}
          >
            {isSubmitting ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.submitBtnText}>Submit Verified Review</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity style={styles.skipBtn} onPress={exitScreen} disabled={isSubmitting}>
            <Text style={styles.skipBtnText}>Skip for now</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FFFFFF' },
  flex: { flex: 1, backgroundColor: '#F3F5F8' },

  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  iconBtn: { width: 38, height: 38, justifyContent: 'center', alignItems: 'center' },
  topBarTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A' },

  scrollContent: { padding: 14, paddingBottom: 24, gap: 12 },

  // Institutional Context Card
  contextCard: {
    backgroundColor: '#0F172A',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#1E293B',
  },
  verifiedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    backgroundColor: 'rgba(16,185,129,0.14)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    marginBottom: 10,
  },
  verifiedPillText: { fontSize: 10, fontWeight: '800', color: '#6EE7B7', letterSpacing: 0.6 },
  partyName: { fontSize: 20, fontWeight: '800', color: '#FFFFFF', letterSpacing: -0.2 },
  contextSub: { fontSize: 12, color: '#94A3B8', marginTop: 4, lineHeight: 17 },
  lotChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    marginTop: 10,
    backgroundColor: '#1E293B',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 6,
  },
  lotChipText: { fontSize: 11, fontWeight: '700', color: '#E2E8F0' },

  // Section Cards
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 15,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sectionLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#475569',
    letterSpacing: 0.8,
    marginBottom: 10,
  },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  charCounter: { fontSize: 11, fontWeight: '700', color: '#64748B', marginBottom: 10 },

  starContainer: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginVertical: 4 },
  starTouch: { padding: 4 },
  ratingLabel: { textAlign: 'center', fontSize: 13, fontWeight: '700', marginTop: 8 },

  // Quick-Tags
  tagGroupTitle: { fontSize: 11, fontWeight: '700', color: '#64748B', marginBottom: 7 },
  tagWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tagChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  tagChipPositive: { backgroundColor: '#ECFDF5', borderColor: '#059669' },
  tagChipNegative: { backgroundColor: '#FEF2F2', borderColor: '#DC2626' },
  tagText: { fontSize: 12, fontWeight: '700', color: '#334155' },
  tagTextPositive: { color: '#047857' },
  tagTextNegative: { color: '#B91C1C' },

  // Input
  textInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    padding: 12,
    fontSize: 14,
    color: '#0F172A',
    minHeight: 104,
  },
  upsertNote: { fontSize: 11, color: '#64748B', marginTop: 8, lineHeight: 16 },

  // Footer
  footer: {
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 10,
    gap: 6,
  },
  submitBtn: {
    backgroundColor: '#059669',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  submitBtnDisabled: { backgroundColor: '#94A3B8' },
  submitBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  skipBtn: { paddingVertical: 10, alignItems: 'center' },
  skipBtnText: { color: '#64748B', fontSize: 13, fontWeight: '700' },

  // Missing Param Fallback
  fallbackCenter: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 28, gap: 8 },
  fallbackTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  fallbackSub: { fontSize: 13, color: '#64748B', textAlign: 'center' },
  fallbackBtn: {
    marginTop: 8,
    backgroundColor: '#0F172A',
    paddingHorizontal: 22,
    paddingVertical: 11,
    borderRadius: 10,
  },
  fallbackBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
});