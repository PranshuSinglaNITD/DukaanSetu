import React, { useState, useEffect, useContext, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  ActivityIndicator,
  TouchableOpacity,
  TextInput,
  Alert,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import apiClient from '../api/client';
import { AuthContext } from '../context/AuthContext';
// @ts-ignore
import { getTrustDesignation } from '../utils/helper.js';

const MAX_REPLY_LENGTH = 500;

interface UserBrief {
  id?: string;
  name: string;
  businessName: string | null;
  role: string;
}

interface Review {
  id: string;
  rating: number;
  feedback: string | null;
  reply: string | null;
  createdAt: string;
  reviewerId?: string;
  revieweeId?: string;
  reviewer?: UserBrief;
  reviewee?: UserBrief;
}

interface ReviewStats {
  id?: string;
  name?: string;
  businessName?: string | null;
  role?: string;
  city?: string | null;
  averageRating: number;
  totalReviews: number;
  verifiedDeliveredTrades?: number;
  distribution?: Record<string, number>;
}

const parseTaggedFeedback = (raw: string | null) => {
  if (!raw || !raw.trim()) return { tags: [] as string[], body: '' };
  const match = raw.trim().match(/^\[([^\]]+)\]\s*(.*)$/s);
  if (!match) return { tags: [] as string[], body: raw.trim() };

  const tags = match[1]
    .split('•')
    .map((t) => t.trim())
    .filter(Boolean);
  return { tags, body: match[2].trim() };
};

const NEGATIVE_KEYWORDS = ['shortage', 'mismatch', 'delayed', 'damaged', 'unfair', 'dispute'];

const isNegativeTag = (tag: string) =>
  NEGATIVE_KEYWORDS.some((kw) => tag.toLowerCase().includes(kw));

export default function MyReviewsScreen({ route, navigation }: any) {
  // @ts-ignore
  const { user } = useContext(AuthContext);
  const currentUserId: string | undefined = user?.id || user?.userId;

  const paramTargetId: string | undefined = route?.params?.targetUserId;
  const paramTargetName: string | undefined = route?.params?.targetUserName;
  const profileUserId = paramTargetId || currentUserId;
  const isOwnProfile = Boolean(currentUserId && profileUserId === currentUserId);

  const [activeTab, setActiveTab] = useState<'received' | 'given'>('received');
  const [stats, setStats] = useState<ReviewStats | null>(null);
  const [receivedReviews, setReceivedReviews] = useState<Review[]>([]);
  const [givenReviews, setGivenReviews] = useState<Review[]>([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [aiSentiment, setAiSentiment] = useState<string | null>(null);
  const [aiMeta, setAiMeta] = useState<{ cached?: boolean; fallback?: boolean } | null>(null);
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);

  const [replyingToId, setReplyingToId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [submittingReplyId, setSubmittingReplyId] = useState<string | null>(null);

  const fetchData = useCallback(
    async (silent = false) => {
      if (!profileUserId) {
        setLoading(false);
        return;
      }
      if (!silent) setLoading(true);
      setErrorMsg(null);

      try {
        if (isOwnProfile) {
          const [receivedRes, givenRes] = await Promise.all([
            apiClient.get(`/reviews/me/${profileUserId}`),
            apiClient.get(`/reviews/given/${profileUserId}`),
          ]);

          if (receivedRes.data?.status === 'success') {
            setReceivedReviews(Array.isArray(receivedRes.data.data) ? receivedRes.data.data : []);
            setStats(receivedRes.data.stats ?? null);
          }
          if (givenRes.data?.status === 'success') {
            setGivenReviews(Array.isArray(givenRes.data.data) ? givenRes.data.data : []);
          }
        } else {
          const res = await apiClient.get(`/reviews/${profileUserId}`);
          if (res.data?.status === 'success') {
            setReceivedReviews(Array.isArray(res.data.data) ? res.data.data : []);
            setStats(res.data.stats ?? null);
          }
        }
      } catch (error: any) {
        const msg =
          error?.response?.data?.error ||
          error?.message ||
          'Failed to load verified trade reviews.';
        setErrorMsg(msg);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [profileUserId, isOwnProfile]
  );

  useEffect(() => {
    setActiveTab('received');
    setAiSentiment(null);
    setAiMeta(null);
    fetchData(false);
  }, [fetchData]);

  useEffect(() => {
    const unsubscribe = navigation.addListener('focus', () => {
      fetchData(true);
    });
    return unsubscribe;
  }, [navigation, fetchData]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchData(true);
  };

  const writtenReviewCount = useMemo(
    () => receivedReviews.filter((r) => Boolean(r.feedback && r.feedback.trim().length > 0)).length,
    [receivedReviews]
  );

  const handleGenerateSentiment = async () => {
    if (!profileUserId || writtenReviewCount === 0) return;
    setIsGeneratingAi(true);
    try {
      const res = await apiClient.get(`/reviews/sentiment/${profileUserId}`);
      if (res.data?.status === 'success') {
        setAiSentiment(res.data.sentimentAnalysis);
        setAiMeta({ cached: res.data.cached, fallback: res.data.fallback });
      }
    } catch (error: any) {
      Alert.alert(
        'Analysis Unavailable',
        error?.response?.data?.error || 'Not enough written reviews to summarize.'
      );
    } finally {
      setIsGeneratingAi(false);
    }
  };

  const openReplyBox = (reviewId: string) => {
    setReplyingToId(reviewId);
    setReplyText('');
  };

  const handleSubmitReply = async (reviewId: string) => {
    const trimmed = replyText.trim();
    if (!trimmed) {
      return Alert.alert('Reply Required', 'Enter a response before posting.');
    }
    if (trimmed.length > MAX_REPLY_LENGTH) {
      return Alert.alert('Reply Too Long', `Keep replies within ${MAX_REPLY_LENGTH} characters.`);
    }

    setSubmittingReplyId(reviewId);
    try {
      // Backend derives user identity strictly from JWT
      const res = await apiClient.put(`/reviews/${reviewId}/reply`, { replyText: trimmed });
      if (res.data?.status === 'success') {
        setReceivedReviews((prev) =>
          prev.map((r) => (r.id === reviewId ? { ...r, reply: trimmed } : r))
        );
        setReplyingToId(null);
        setReplyText('');
      }
    } catch (error: any) {
      Alert.alert(
        'Reply Failed',
        error?.response?.data?.error || error?.message || 'Could not post reply.'
      );
    } finally {
      setSubmittingReplyId(null);
    }
  };

  const avgRating = Number(stats?.averageRating ?? (isOwnProfile ? user?.averageRating : 0) ?? 0);
  const totalReviews = Number(stats?.totalReviews ?? receivedReviews.length ?? 0);
  const verifiedTrades = Number(stats?.verifiedDeliveredTrades ?? 0);
  const trustBadge = getTrustDesignation(avgRating, totalReviews);

  const distribution = useMemo(() => {
    if (stats?.distribution) return stats.distribution;
    const d: Record<string, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    for (const r of receivedReviews) {
      const k = String(Math.min(5, Math.max(1, Math.round(r.rating))));
      d[k] = (d[k] || 0) + 1;
    }
    return d;
  }, [stats, receivedReviews]);

  const headerEntityName =
    stats?.businessName ||
    stats?.name ||
    paramTargetName ||
    (isOwnProfile ? user?.businessName || user?.name : 'Trade Partner');

  const renderStars = (rating: number, size = 14) =>
    Array.from({ length: 5 }).map((_, idx) => (
      <Ionicons
        key={idx}
        name={idx < rating ? 'star' : 'star-outline'}
        size={size}
        color={idx < rating ? '#F59E0B' : '#CBD5E1'}
      />
    ));

  const renderListHeader = () => (
    <View style={styles.listHeaderWrap}>
      {/* ─── Institutional Trust Scorecard ─── */}
      <View style={styles.scorecard}>
        <View style={styles.scorecardTop}>
          <View style={{ flex: 1, paddingRight: 10 }}>
            <Text style={styles.scorecardKicker}>
              {isOwnProfile ? 'YOUR TRADE REPUTATION' : 'VERIFIED COUNTERPARTY SCORE'}
            </Text>
            <Text style={styles.scorecardEntity} numberOfLines={1}>
              {headerEntityName}
            </Text>
            <Text style={styles.scorecardMeta} numberOfLines={1}>
              {[stats?.role, stats?.city].filter(Boolean).join(' • ') || 'DukaanSetu Network'}
            </Text>
          </View>
          <View style={[styles.tierPill, { backgroundColor: trustBadge.bg }]}>
            <Text style={[styles.tierPillText, { color: trustBadge.color }]}>
              {trustBadge.title}
            </Text>
          </View>
        </View>

        <View style={styles.scorecardBody}>
          {/* Left Big Score */}
          <View style={styles.bigScoreCol}>
            <Text style={styles.bigScoreNum}>
              {totalReviews > 0 ? avgRating.toFixed(1) : '—'}
            </Text>
            <View style={styles.bigStarsRow}>{renderStars(Math.round(avgRating), 13)}</View>
            <Text style={styles.bigScoreSub}>
              {totalReviews} {totalReviews === 1 ? 'review' : 'reviews'}
            </Text>
          </View>

          <View style={styles.scoreDivider} />

          {/* Right Star Histogram */}
          <View style={styles.histogramCol}>
            {[5, 4, 3, 2, 1].map((star) => {
              const count = Number(distribution[String(star)] || 0);
              const pct = totalReviews > 0 ? Math.round((count / totalReviews) * 100) : 0;
              return (
                <View key={star} style={styles.histRow}>
                  <Text style={styles.histStar}>{star}★</Text>
                  <View style={styles.histTrack}>
                    <View style={[styles.histFill, { width: `${pct}%` }]} />
                  </View>
                  <Text style={styles.histCount}>{count}</Text>
                </View>
              );
            })}
          </View>
        </View>

        <View style={styles.scorecardFoot}>
          <MaterialCommunityIcons name="truck-check-outline" size={14} color="#34D399" />
          <Text style={styles.scorecardFootText}>
            {verifiedTrades} verified delivered {verifiedTrades === 1 ? 'shipment' : 'shipments'} on DukaanSetu
          </Text>
        </View>
      </View>

      {/* ─── Reputation Summary (Only on Received Tab) ─── */}
      {activeTab === 'received' && (
        <View style={styles.summaryBlock}>
          {aiSentiment ? (
            <View style={styles.aiResultBox}>
              <View style={styles.aiResultHeader}>
                <View style={styles.aiTitleRow}>
                  <MaterialCommunityIcons name="chart-timeline-variant" size={16} color="#0F172A" />
                  <Text style={styles.aiResultTitle}>REPUTATION SUMMARY</Text>
                </View>
                <Text style={styles.aiMetaTag}>
                  {aiMeta?.fallback ? 'Statistical' : aiMeta?.cached ? 'Cached' : 'Live AI'}
                </Text>
              </View>
              <Text style={styles.aiResultText}>{aiSentiment}</Text>
            </View>
          ) : (
            <TouchableOpacity
              style={[
                styles.aiButton,
                (isGeneratingAi || writtenReviewCount === 0) && styles.aiButtonDisabled,
              ]}
              onPress={handleGenerateSentiment}
              disabled={isGeneratingAi || writtenReviewCount === 0}
              activeOpacity={0.8}
            >
              {isGeneratingAi ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <MaterialCommunityIcons name="text-box-search-outline" size={18} color="#FFFFFF" />
              )}
              <Text style={styles.aiButtonText}>
                {isGeneratingAi
                  ? 'Summarizing Trade Feedback…'
                  : writtenReviewCount === 0
                    ? 'Written Feedback Needed for Summary'
                    : `Summarize ${writtenReviewCount} Written ${writtenReviewCount === 1 ? 'Review' : 'Reviews'}`}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}
    </View>
  );

  const renderReviewCard = ({ item }: { item: Review }) => {
    const isReceived = activeTab === 'received';
    const targetUser = isReceived ? item.reviewer : item.reviewee;
    const dateStr = new Date(item.createdAt).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });

    const { tags, body } = parseTaggedFeedback(item.feedback);
    const isReplyingHere = isOwnProfile && isReceived && replyingToId === item.id;
    const isPostingHere = submittingReplyId === item.id;

    return (
      <View style={styles.reviewCard}>
        <View style={styles.reviewHeader}>
          <View style={{ flex: 1, paddingRight: 10 }}>
            <Text style={styles.reviewerName} numberOfLines={1}>
              {isReceived
                ? targetUser?.businessName || targetUser?.name || 'Verified Partner'
                : `To: ${targetUser?.businessName || targetUser?.name || 'Verified Partner'}`}
            </Text>
            <Text style={styles.reviewerRole}>
              {[targetUser?.role, dateStr].filter(Boolean).join(' • ')}
            </Text>
          </View>
          <View style={styles.starBadge}>
            <View style={styles.starRow}>{renderStars(item.rating, 13)}</View>
            <Text style={styles.starValue}>{Number(item.rating).toFixed(1)}</Text>
          </View>
        </View>

        {/* Structured Trade Tags (Parsed from ReviewForm) */}
        {tags.length > 0 && (
          <View style={styles.tagRow}>
            {tags.map((tag) => {
              const neg = isNegativeTag(tag);
              return (
                <View
                  key={tag}
                  style={[styles.tradeTag, neg ? styles.tradeTagNeg : styles.tradeTagPos]}
                >
                  <Text style={[styles.tradeTagText, neg ? styles.tagTextNeg : styles.tagTextPos]}>
                    {tag}
                  </Text>
                </View>
              );
            })}
          </View>
        )}

        {body ? (
          <Text style={styles.feedbackText}>“{body}”</Text>
        ) : tags.length === 0 ? (
          <Text style={styles.emptyFeedback}>Verified star rating (no written note).</Text>
        ) : null}

        {/* Existing Reply */}
        {item.reply ? (
          <View style={styles.sellerReplyBox}>
            <Text style={styles.replyLabel}>
              {isOwnProfile && isReceived ? 'Your Official Response' : 'Counterparty Response'}
            </Text>
            <Text style={styles.replyText}>{item.reply}</Text>
          </View>
        ) : isReplyingHere ? (
          <View style={styles.replyInputContainer}>
            <TextInput
              style={styles.replyInput}
              placeholder="Write a concise, professional response..."
              placeholderTextColor="#94A3B8"
              value={replyText}
              onChangeText={setReplyText}
              maxLength={MAX_REPLY_LENGTH}
              multiline
            />
            <View style={styles.replyActions}>
              <Text style={styles.replyCharCount}>
                {replyText.trim().length}/{MAX_REPLY_LENGTH}
              </Text>
              <View style={styles.replyBtnGroup}>
                <TouchableOpacity
                  onPress={() => {
                    setReplyingToId(null);
                    setReplyText('');
                  }}
                  disabled={isPostingHere}
                >
                  <Text style={styles.cancelText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.submitReplyBtn, isPostingHere && { opacity: 0.6 }]}
                  onPress={() => handleSubmitReply(item.id)}
                  disabled={isPostingHere}
                >
                  {isPostingHere ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.submitReplyText}>Post Reply</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        ) : isOwnProfile && isReceived ? (
          <TouchableOpacity style={styles.openReplyBtn} onPress={() => openReplyBox(item.id)}>
            <Ionicons name="arrow-undo-outline" size={14} color="#0F172A" />
            <Text style={styles.openReplyText}>Respond to Review</Text>
          </TouchableOpacity>
        ) : !isReceived && isOwnProfile && item.revieweeId ? (
          <TouchableOpacity
            style={styles.openReplyBtn}
            onPress={() =>
              navigation.navigate('ReviewForm', {
                revieweeId: item.revieweeId,
                revieweeName: targetUser?.businessName || targetUser?.name,
                initialRating: item.rating,
                initialFeedback: body,
              })
            }
          >
            <Ionicons name="create-outline" size={14} color="#059669" />
            <Text style={[styles.openReplyText, { color: '#059669' }]}>Update Review</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  };

  const activeData = activeTab === 'received' ? receivedReviews : givenReviews;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <StatusBar barStyle="dark-content" />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}
      >
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.iconBtn}>
            <Ionicons name="arrow-back" size={22} color="#0F172A" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>
            {isOwnProfile ? 'Ratings & Trade Trust' : 'Trader Reputation'}
          </Text>
          <TouchableOpacity onPress={onRefresh} style={styles.iconBtn}>
            <Ionicons name="refresh-outline" size={20} color="#475569" />
          </TouchableOpacity>
        </View>

        {/* Tab Bar (Shown only on own profile) */}
        {isOwnProfile && (
          <View style={styles.tabContainer}>
            <TouchableOpacity
              style={[styles.tabButton, activeTab === 'received' && styles.activeTab]}
              onPress={() => setActiveTab('received')}
            >
              <Text style={[styles.tabText, activeTab === 'received' && styles.activeTabText]}>
                Received ({receivedReviews.length})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.tabButton, activeTab === 'given' && styles.activeTab]}
              onPress={() => setActiveTab('given')}
            >
              <Text style={[styles.tabText, activeTab === 'given' && styles.activeTabText]}>
                Given ({givenReviews.length})
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {errorMsg && (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText} numberOfLines={2}>
              {errorMsg}
            </Text>
            <TouchableOpacity onPress={() => fetchData(false)}>
              <Text style={styles.retryText}>Retry</Text>
            </TouchableOpacity>
          </View>
        )}

        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color="#059669" />
          </View>
        ) : (
          <FlatList
            data={activeData}
            keyExtractor={(item) => item.id}
            renderItem={renderReviewCard}
            ListHeaderComponent={renderListHeader}
            contentContainerStyle={styles.listContainer}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
            ListEmptyComponent={
              <View style={styles.emptyWrap}>
                <Ionicons name="star-outline" size={44} color="#CBD5E1" />
                <Text style={styles.emptyTitle}>
                  {activeTab === 'received' ? 'No Verified Reviews Yet' : 'No Reviews Written Yet'}
                </Text>
                <Text style={styles.emptySub}>
                  {activeTab === 'received'
                    ? 'Verified reviews unlock once shipments are marked DELIVERED.'
                    : 'Rate suppliers or buyers after completing a delivered shipment.'}
                </Text>
              </View>
            }
          />
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FFFFFF' },
  flex: { flex: 1, backgroundColor: '#F3F5F8' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },

  header: {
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
  headerTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A' },

  tabContainer: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  tabButton: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
    borderBottomWidth: 2,
    borderColor: 'transparent',
  },
  activeTab: { borderColor: '#059669' },
  tabText: { fontSize: 13, fontWeight: '700', color: '#64748B' },
  activeTabText: { color: '#0F172A', fontWeight: '800' },

  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FEF2F2',
    borderBottomWidth: 1,
    borderBottomColor: '#FECACA',
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  errorText: { fontSize: 12, color: '#B91C1C', flex: 1, marginRight: 10 },
  retryText: { fontSize: 12, fontWeight: '800', color: '#B91C1C' },

  listContainer: { padding: 14, paddingBottom: 36 },
  listHeaderWrap: { marginBottom: 14 },

  // Scorecard
  scorecard: {
    backgroundColor: '#0F172A',
    borderRadius: 14,
    padding: 15,
    borderWidth: 1,
    borderColor: '#1E293B',
  },
  scorecardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  scorecardKicker: {
    fontSize: 9,
    fontWeight: '800',
    color: '#34D399',
    letterSpacing: 0.8,
    marginBottom: 3,
  },
  scorecardEntity: { fontSize: 18, fontWeight: '800', color: '#FFFFFF' },
  scorecardMeta: { fontSize: 11, color: '#94A3B8', marginTop: 2, fontWeight: '600' },
  tierPill: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 6 },
  tierPillText: { fontSize: 10, fontWeight: '800', textTransform: 'uppercase' },

  scorecardBody: { flexDirection: 'row', alignItems: 'center' },
  bigScoreCol: { width: 96, alignItems: 'center' },
  bigScoreNum: {
    fontSize: 32,
    fontWeight: '900',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  bigStarsRow: { flexDirection: 'row', gap: 2, marginTop: 3 },
  bigScoreSub: { fontSize: 11, color: '#94A3B8', fontWeight: '600', marginTop: 4 },
  scoreDivider: { width: 1, height: 74, backgroundColor: '#1E293B', marginHorizontal: 14 },

  histogramCol: { flex: 1, gap: 5 },
  histRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  histStar: { width: 22, fontSize: 11, fontWeight: '700', color: '#CBD5E1' },
  histTrack: {
    flex: 1,
    height: 6,
    backgroundColor: '#1E293B',
    borderRadius: 3,
    overflow: 'hidden',
  },
  histFill: { height: 6, backgroundColor: '#F59E0B', borderRadius: 3 },
  histCount: {
    width: 22,
    fontSize: 11,
    fontWeight: '700',
    color: '#94A3B8',
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },

  scorecardFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 14,
    paddingTop: 11,
    borderTopWidth: 1,
    borderTopColor: '#1E293B',
  },
  scorecardFootText: { fontSize: 11, color: '#CBD5E1', fontWeight: '600' },

  // Summary Block
  summaryBlock: { marginTop: 10 },
  aiButton: {
    flexDirection: 'row',
    backgroundColor: '#1E293B',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 11,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  aiButtonDisabled: { backgroundColor: '#94A3B8' },
  aiButtonText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },

  aiResultBox: {
    backgroundColor: '#FFFFFF',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  aiResultHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  aiTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  aiResultTitle: { fontSize: 11, fontWeight: '800', color: '#0F172A', letterSpacing: 0.6 },
  aiMetaTag: {
    fontSize: 10,
    fontWeight: '800',
    color: '#047857',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
  },
  aiResultText: { fontSize: 13, color: '#334155', lineHeight: 20 },

  // Review Cards
  reviewCard: {
    backgroundColor: '#FFFFFF',
    padding: 14,
    borderRadius: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  reviewHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  reviewerName: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  reviewerRole: { fontSize: 11, color: '#64748B', marginTop: 2, fontWeight: '600' },
  starBadge: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  starRow: { flexDirection: 'row', gap: 1 },
  starValue: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0F172A',
    fontVariant: ['tabular-nums'],
  },

  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 },
  tradeTag: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, borderWidth: 1 },
  tradeTagPos: { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' },
  tradeTagNeg: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  tradeTagText: { fontSize: 10, fontWeight: '800' },
  tagTextPos: { color: '#047857' },
  tagTextNeg: { color: '#B91C1C' },

  feedbackText: { fontSize: 13, color: '#334155', lineHeight: 19 },
  emptyFeedback: { fontSize: 12, fontStyle: 'italic', color: '#94A3B8' },

  sellerReplyBox: {
    marginTop: 10,
    backgroundColor: '#F8FAFC',
    padding: 10,
    borderRadius: 9,
    borderLeftWidth: 3,
    borderLeftColor: '#059669',
  },
  replyLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#047857',
    marginBottom: 3,
    textTransform: 'uppercase',
  },
  replyText: { fontSize: 13, color: '#334155', lineHeight: 18 },

  openReplyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    marginTop: 10,
    paddingVertical: 4,
  },
  openReplyText: { color: '#0F172A', fontSize: 12, fontWeight: '800' },

  replyInputContainer: { marginTop: 10 },
  replyInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 9,
    padding: 10,
    fontSize: 13,
    color: '#0F172A',
    minHeight: 68,
    textAlignVertical: 'top',
  },
  replyActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
  },
  replyCharCount: { fontSize: 11, color: '#64748B', fontWeight: '600' },
  replyBtnGroup: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  cancelText: { color: '#64748B', fontSize: 13, fontWeight: '700' },
  submitReplyBtn: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    minWidth: 88,
    alignItems: 'center',
  },
  submitReplyText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },

  emptyWrap: { alignItems: 'center', paddingTop: 44, paddingHorizontal: 24 },
  emptyTitle: { fontSize: 15, fontWeight: '800', color: '#475569', marginTop: 10 },
  emptySub: {
    fontSize: 12,
    color: '#94A3B8',
    textAlign: 'center',
    marginTop: 4,
    lineHeight: 18,
  },
});