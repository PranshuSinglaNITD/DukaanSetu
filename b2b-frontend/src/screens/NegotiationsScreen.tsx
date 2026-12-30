import React, { useState, useEffect, useContext, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  FlatList,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { AuthContext } from '../context/AuthContext';
import apiClient from '../api/client';

type FilterTab = 'ALL' | 'ACTIVE' | 'ACCEPTED' | 'REJECTED';

interface OfferSummary {
  id: string;
  senderId: string;
  price: number;
  quantity?: number | null;
  message?: string | null;
  status: string;
  createdAt: string;
}

interface NegotiationItem {
  id: string;
  buyerId: string;
  sellerId: string;
  status: 'ACTIVE' | 'ACCEPTED' | 'REJECTED' | string;
  updatedAt: string;
  buyer?: { id?: string; name?: string; businessName?: string | null } | null;
  seller?: { id?: string; name?: string; businessName?: string | null } | null;
  product?: {
    id: string;
    name: string;
    price: number;
    unit?: string;
    stock?: number;
    reservedStock?: number;
  } | null;
  offers?: OfferSummary[];
}

const FILTER_TABS: { key: FilterTab; label: string }[] = [
  { key: 'ALL', label: 'All' },
  { key: 'ACTIVE', label: 'Active' },
  { key: 'ACCEPTED', label: 'Locked' },
  { key: 'REJECTED', label: 'Rejected' },
];

const formatRupees = (val: number) =>
  `₹${Number(val || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export default function NegotiationsScreen({ navigation }: any) {
  // @ts-ignore
  const { user } = useContext(AuthContext);
  const currentUserId = user?.id || user?.userId;

  const [negotiations, setNegotiations] = useState<NegotiationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<FilterTab>('ALL');

  const fetchInbox = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setErrorMsg(null);
    try {
      const response = await apiClient.get('/negotiation/inbox');
      setNegotiations(response.data?.data ?? []);
    } catch (error: any) {
      const msg = error?.response?.data?.error || 'Could not load negotiations. Pull to retry.';
      setErrorMsg(msg);
      console.error('Inbox Error:', msg);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchInbox(false);
    const unsubscribe = navigation.addListener('focus', () => {
      // Refresh silently on focus so returning from detail doesn't flash a full-screen spinner
      fetchInbox(true);
    });
    return unsubscribe;
  }, [navigation, fetchInbox]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchInbox(true);
  };

  const filteredNegotiations = useMemo(() => {
    if (activeFilter === 'ALL') return negotiations;
    return negotiations.filter((n) => n.status === activeFilter);
  }, [negotiations, activeFilter]);

  const counts = useMemo(() => {
    const map: Record<FilterTab, number> = {
      ALL: negotiations.length,
      ACTIVE: 0,
      ACCEPTED: 0,
      REJECTED: 0,
    };
    for (const n of negotiations) {
      if (n.status === 'ACTIVE') map.ACTIVE++;
      else if (n.status === 'ACCEPTED') map.ACCEPTED++;
      else if (n.status === 'REJECTED') map.REJECTED++;
    }
    return map;
  }, [negotiations]);

  const getStatusStyle = (status: string) => {
    if (status === 'ACCEPTED') return { bg: '#DCFCE7', text: '#15803D', label: 'LOCKED' };
    if (status === 'REJECTED') return { bg: '#FEE2E2', text: '#B91C1C', label: 'REJECTED' };
    return { bg: '#FEF3C7', text: '#B45309', label: 'ACTIVE' };
  };

  const renderNegotiationCard = ({ item: neg }: { item: NegotiationItem }) => {
    const isBuyer = neg.buyerId === currentUserId;
    const otherParty = isBuyer ? neg.seller : neg.buyer;
    const partyDisplayName =
      otherParty?.businessName || otherParty?.name || (isBuyer ? 'Seller' : 'Buyer');

    const latestOffer = neg.offers?.[0];
    const unit = neg.product?.unit || 'KG';
    const qty = latestOffer?.quantity ?? 1;
    const dealTotal = latestOffer ? latestOffer.price * qty : null;

    const availableStock =
      neg.product && typeof neg.product.stock === 'number'
        ? Math.max(0, neg.product.stock - (neg.product.reservedStock ?? 0))
        : null;

    const isLowStock =
      neg.status === 'ACTIVE' && availableStock !== null && availableStock < qty;

    const isMyTurn =
      neg.status === 'ACTIVE' &&
      Boolean(latestOffer) &&
      latestOffer!.senderId !== currentUserId;

    const statusMeta = getStatusStyle(neg.status);
    const updatedDate = neg.updatedAt
      ? new Date(neg.updatedAt).toLocaleDateString('en-IN', {
          day: 'numeric',
          month: 'short',
        })
      : '';

    return (
      <TouchableOpacity
        style={styles.card}
        activeOpacity={0.85}
        onPress={() => navigation.navigate('NegotiationDetail', { negotiationId: neg.id })}
      >
        {/* Top Row: Product + Status Badge */}
        <View style={styles.cardHeader}>
          <Text style={styles.productName} numberOfLines={1}>
            {neg.product?.name || 'Product Lot'}
          </Text>
          <View style={[styles.badge, { backgroundColor: statusMeta.bg }]}>
            <Text style={[styles.badgeText, { color: statusMeta.text }]}>{statusMeta.label}</Text>
          </View>
        </View>

        {/* Counterparty + Role + Date */}
        <View style={styles.metaRow}>
          <Text style={styles.partyText} numberOfLines={1}>
            {isBuyer ? 'Seller: ' : 'Buyer: '}
            <Text style={styles.partyNameBold}>{partyDisplayName}</Text>
          </Text>
          <Text style={styles.dateText}>{updatedDate}</Text>
        </View>

        {/* Latest Offer Strip */}
        {latestOffer && (
          <View style={styles.latestOfferBox}>
            <View style={{ flex: 1 }}>
              <Text style={styles.offerLabel}>
                {latestOffer.senderId === currentUserId ? 'Your Offer' : 'Counterparty Offer'}
              </Text>
              <Text style={styles.offerPrice}>
                {formatRupees(latestOffer.price)}/{unit}
                <Text style={styles.offerQty}> × {qty} {unit}</Text>
              </Text>
            </View>
            {dealTotal !== null && (
              <View style={styles.totalCol}>
                <Text style={styles.offerLabel}>Deal Value</Text>
                <Text style={styles.totalValue}>{formatRupees(dealTotal)}</Text>
              </View>
            )}
          </View>
        )}

        {/* Turn / Stock / Dispatch Hint Footer */}
        <View style={styles.footerRow}>
          {neg.status === 'ACTIVE' && (
            <View style={[styles.pill, isMyTurn ? styles.pillAction : styles.pillWait]}>
              <Ionicons
                name={isMyTurn ? 'notifications-outline' : 'time-outline'}
                size={12}
                color={isMyTurn ? '#1D4ED8' : '#64748B'}
              />
              <Text style={[styles.pillText, isMyTurn ? styles.pillTextAction : styles.pillTextWait]}>
                {isMyTurn ? 'Your turn to respond' : 'Waiting for counterparty'}
              </Text>
            </View>
          )}

          {neg.status === 'ACCEPTED' && (
            <View style={[styles.pill, styles.pillLocked]}>
              <Ionicons name="lock-closed-outline" size={12} color="#15803D" />
              <Text style={[styles.pillText, { color: '#15803D' }]}>
                {isBuyer ? 'Deal locked • Awaiting dispatch' : 'Stock reserved • Ready for dispatch'}
              </Text>
            </View>
          )}

          {isLowStock && (
            <View style={[styles.pill, styles.pillWarn]}>
              <Ionicons name="warning-outline" size={12} color="#B91C1C" />
              <Text style={[styles.pillText, { color: '#B91C1C' }]}>
                Only {availableStock} {unit} free
              </Text>
            </View>
          )}
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color="#1E293B" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Negotiations Inbox</Text>
        <TouchableOpacity onPress={onRefresh} style={styles.backBtn}>
          <Ionicons name="refresh-outline" size={22} color="#475569" />
        </TouchableOpacity>
      </View>

      {/* Filter Tabs */}
      <View style={styles.filterRow}>
        {FILTER_TABS.map((tab) => {
          const selected = activeFilter === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={[styles.filterChip, selected && styles.filterChipActive]}
              onPress={() => setActiveFilter(tab.key)}
            >
              <Text style={[styles.filterText, selected && styles.filterTextActive]}>
                {tab.label} ({counts[tab.key]})
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Error Banner */}
      {errorMsg && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{errorMsg}</Text>
          <TouchableOpacity onPress={() => fetchInbox(false)}>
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
          data={filteredNegotiations}
          keyExtractor={(item) => item.id}
          renderItem={renderNegotiationCard}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <Ionicons name="chatbubbles-outline" size={48} color="#CBD5E1" />
              <Text style={styles.emptyText}>
                {activeFilter === 'ALL'
                  ? 'You have no negotiations yet.'
                  : `No ${activeFilter.toLowerCase()} negotiations.`}
              </Text>
            </View>
          }
        />
      )}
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
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  backBtn: { width: 40, height: 40, justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontSize: 19, fontWeight: '800', color: '#0F172A' },

  // Filter Bar
  filterRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  filterChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
  },
  filterChipActive: { backgroundColor: '#0F172A' },
  filterText: { fontSize: 12, fontWeight: '700', color: '#475569' },
  filterTextActive: { color: '#FFF' },

  // Error Banner
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FEF2F2',
    borderBottomWidth: 1,
    borderBottomColor: '#FECACA',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  errorText: { fontSize: 13, color: '#B91C1C', flex: 1, marginRight: 12 },
  retryText: { fontSize: 13, fontWeight: '800', color: '#B91C1C' },

  // List & Card
  listContent: { padding: 16, paddingBottom: 40 },
  card: {
    backgroundColor: '#FFF',
    padding: 15,
    borderRadius: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  productName: { fontSize: 16, fontWeight: '800', color: '#0F172A', flex: 1, marginRight: 8 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  badgeText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.4 },

  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  partyText: { fontSize: 13, color: '#64748B', flex: 1, marginRight: 8 },
  partyNameBold: { fontWeight: '700', color: '#334155' },
  dateText: { fontSize: 11, color: '#94A3B8', fontWeight: '600' },

  latestOfferBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#F1F5F9',
  },
  offerLabel: { fontSize: 11, color: '#64748B', fontWeight: '600' },
  offerPrice: { fontSize: 15, fontWeight: '800', color: '#0F172A', marginTop: 2 },
  offerQty: { fontSize: 13, fontWeight: '600', color: '#475569' },
  totalCol: { alignItems: 'flex-end' },
  totalValue: { fontSize: 15, fontWeight: '800', color: '#15803D', marginTop: 2 },

  footerRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  pillAction: { backgroundColor: '#EFF6FF' },
  pillWait: { backgroundColor: '#F1F5F9' },
  pillLocked: { backgroundColor: '#F0FDF4' },
  pillWarn: { backgroundColor: '#FEF2F2' },
  pillText: { fontSize: 11, fontWeight: '700' },
  pillTextAction: { color: '#1D4ED8' },
  pillTextWait: { color: '#64748B' },

  emptyCard: { padding: 40, alignItems: 'center', justifyContent: 'center', marginTop: 40 },
  emptyText: { color: '#94A3B8', fontSize: 15, marginTop: 12, textAlign: 'center' },
});