import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  RefreshControl,
  TextInput,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import apiClient from '../api/client';

type FilterKey = 'ALL' | 'LOW_STOCK' | 'EXPIRING';

interface InventoryItem {
  id: string;
  name: string;
  category?: string | null;
  buyPrice: number;
  quantity: number;
  unit: string;
  expiryDate?: string | null;
  updatedAt?: string;
}

const LOW_STOCK_THRESHOLD = 10;
const EXPIRY_WARNING_DAYS = 14;
const MS_PER_DAY = 1000 * 60 * 60 * 24;

const formatRupees = (val: number) =>
  `₹${Number(val || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const getExpiryStatus = (expiryDate?: string | null) => {
  if (!expiryDate) return null;
  const parsed = new Date(expiryDate);
  if (Number.isNaN(parsed.getTime())) return null;

  const daysLeft = Math.ceil((parsed.getTime() - Date.now()) / MS_PER_DAY);
  if (daysLeft < 0) {
    return { kind: 'EXPIRED' as const, label: 'Expired', daysLeft };
  }
  if (daysLeft <= EXPIRY_WARNING_DAYS) {
    return {
      kind: 'SOON' as const,
      label: daysLeft === 0 ? 'Expires today' : `Expires in ${daysLeft}d`,
      daysLeft,
    };
  }
  return {
    kind: 'OK' as const,
    label: `Exp ${parsed.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`,
    daysLeft,
  };
};

export default function InventoryScreen({ navigation }: any) {
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<FilterKey>('ALL');

  const fetchInventory = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setErrorMsg(null);
    try {
      const response = await apiClient.get('/inventory');
      setInventory(response.data?.data ?? []);
    } catch (error: any) {
      const msg = error?.response?.data?.error || 'Could not load warehouse inventory.';
      setErrorMsg(msg);
      console.error('Error fetching inventory:', msg);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchInventory(false);
    const unsubscribe = navigation.addListener('focus', () => {
      fetchInventory(true);
    });
    return unsubscribe;
  }, [navigation, fetchInventory]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchInventory(true);
  };

  const metrics = useMemo(() => {
    let totalValue = 0;
    let lowStockCount = 0;
    let expiringCount = 0;

    for (const item of inventory) {
      totalValue += (Number(item.buyPrice) || 0) * (Number(item.quantity) || 0);
      if (item.quantity <= LOW_STOCK_THRESHOLD) lowStockCount++;
      const exp = getExpiryStatus(item.expiryDate);
      if (exp && (exp.kind === 'EXPIRED' || exp.kind === 'SOON')) expiringCount++;
    }

    return {
      totalItems: inventory.length,
      totalValue,
      lowStockCount,
      expiringCount,
    };
  }, [inventory]);

  const filteredInventory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return inventory.filter((item) => {
      if (q) {
        const matchesName = item.name?.toLowerCase().includes(q);
        const matchesCat = item.category?.toLowerCase().includes(q);
        if (!matchesName && !matchesCat) return false;
      }

      if (activeFilter === 'LOW_STOCK') {
        return item.quantity <= LOW_STOCK_THRESHOLD;
      }

      if (activeFilter === 'EXPIRING') {
        const exp = getExpiryStatus(item.expiryDate);
        return Boolean(exp && (exp.kind === 'EXPIRED' || exp.kind === 'SOON'));
      }

      return true;
    });
  }, [inventory, searchQuery, activeFilter]);

  const renderItem = ({ item }: { item: InventoryItem }) => {
    const isOut = item.quantity <= 0;
    const isLow = item.quantity > 0 && item.quantity <= LOW_STOCK_THRESHOLD;
    const expiry = getExpiryStatus(item.expiryDate);
    const stockValue = (Number(item.buyPrice) || 0) * (Number(item.quantity) || 0);

    return (
      <TouchableOpacity
        style={styles.card}
        activeOpacity={0.82}
        onPress={() => navigation.navigate('InventoryDetail', { item })}
      >
        <View style={styles.cardTop}>
          <View style={[styles.iconBg, isOut && styles.iconBgDanger, isLow && styles.iconBgWarn]}>
            <MaterialCommunityIcons
              name="package-variant-closed"
              size={24}
              color={isOut ? '#DC2626' : isLow ? '#D97706' : '#2563EB'}
            />
          </View>

          <View style={styles.details}>
            <Text style={styles.itemName} numberOfLines={1}>
              {item.name}
            </Text>
            <Text style={styles.itemSub} numberOfLines={1}>
              {item.category ? `${item.category} • ` : ''}
              Cost {formatRupees(item.buyPrice)}/{item.unit}
            </Text>
            <Text style={styles.valueSub}>Stock value: {formatRupees(stockValue)}</Text>
          </View>

          <View
            style={[
              styles.stockTag,
              isOut && styles.stockTagDanger,
              isLow && styles.stockTagWarn,
            ]}
          >
            <Text
              style={[
                styles.stockText,
                isOut && styles.textDanger,
                isLow && styles.textWarn,
              ]}
            >
              {item.quantity}
            </Text>
            <Text style={styles.unitText}>{item.unit} left</Text>
          </View>
        </View>

        {(isOut || isLow || expiry) && (
          <View style={styles.badgeRow}>
            {isOut && (
              <View style={[styles.badge, styles.badgeDanger]}>
                <Text style={[styles.badgeText, styles.textDanger]}>OUT OF STOCK</Text>
              </View>
            )}
            {isLow && (
              <View style={[styles.badge, styles.badgeWarn]}>
                <Text style={[styles.badgeText, styles.textWarn]}>LOW STOCK</Text>
              </View>
            )}
            {expiry && (
              <View
                style={[
                  styles.badge,
                  expiry.kind === 'EXPIRED'
                    ? styles.badgeDanger
                    : expiry.kind === 'SOON'
                      ? styles.badgeWarn
                      : styles.badgeNeutral,
                ]}
              >
                <Text
                  style={[
                    styles.badgeText,
                    expiry.kind === 'EXPIRED'
                      ? styles.textDanger
                      : expiry.kind === 'SOON'
                        ? styles.textWarn
                        : styles.textNeutral,
                  ]}
                >
                  {expiry.label}
                </Text>
              </View>
            )}
          </View>
        )}
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.iconBtn}>
          <Ionicons name="arrow-back" size={24} color="#0F172A" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>My Warehouse</Text>
        <TouchableOpacity onPress={onRefresh} style={styles.iconBtn}>
          <Ionicons name="refresh-outline" size={22} color="#475569" />
        </TouchableOpacity>
      </View>

      {/* Summary Metrics Strip */}
      <View style={styles.summaryRow}>
        <View style={styles.summaryCard}>
          <Text style={styles.summaryLabel}>Stock Value</Text>
          <Text style={styles.summaryValue} numberOfLines={1}>
            {formatRupees(metrics.totalValue)}
          </Text>
        </View>
        <View style={styles.summaryCard}>
          <Text style={styles.summaryLabel}>Low / Out</Text>
          <Text
            style={[
              styles.summaryValue,
              metrics.lowStockCount > 0 && styles.textDanger,
            ]}
          >
            {metrics.lowStockCount}
          </Text>
        </View>
        <View style={styles.summaryCard}>
          <Text style={styles.summaryLabel}>Expiring</Text>
          <Text
            style={[
              styles.summaryValue,
              metrics.expiringCount > 0 && styles.textWarn,
            ]}
          >
            {metrics.expiringCount}
          </Text>
        </View>
      </View>

      {/* Search + Filter Chips */}
      <View style={styles.controlsWrap}>
        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={18} color="#94A3B8" />
          <TextInput
            style={styles.searchInput}
            placeholder="Search item or category..."
            placeholderTextColor="#94A3B8"
            value={searchQuery}
            onChangeText={setSearchQuery}
            returnKeyType="search"
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <Ionicons name="close-circle" size={18} color="#94A3B8" />
            </TouchableOpacity>
          )}
        </View>

        <View style={styles.filterRow}>
          {(
            [
              { key: 'ALL', label: `All (${metrics.totalItems})` },
              { key: 'LOW_STOCK', label: `Low Stock (${metrics.lowStockCount})` },
              { key: 'EXPIRING', label: `Expiring (${metrics.expiringCount})` },
            ] as { key: FilterKey; label: string }[]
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
      </View>

      {/* Error Banner */}
      {errorMsg && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{errorMsg}</Text>
          <TouchableOpacity onPress={() => fetchInventory(false)}>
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
          data={filteredInventory}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <Ionicons name="cube-outline" size={48} color="#CBD5E1" />
              <Text style={styles.emptyText}>
                {inventory.length === 0
                  ? 'Your warehouse inventory is empty.'
                  : 'No items match your current filter.'}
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
  iconBtn: { width: 40, height: 40, justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontSize: 19, fontWeight: '800', color: '#0F172A' },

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
  summaryLabel: { fontSize: 11, fontWeight: '700', color: '#64748B', textTransform: 'uppercase' },
  summaryValue: { fontSize: 16, fontWeight: '800', color: '#0F172A', marginTop: 2 },

  // Controls
  controlsWrap: { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 10 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 42,
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A' },
  filterRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  filterChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#E2E8F0',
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
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 16,
    paddingVertical: 10,
    marginBottom: 4,
  },
  errorText: { fontSize: 13, color: '#B91C1C', flex: 1, marginRight: 12 },
  retryText: { fontSize: 13, fontWeight: '800', color: '#B91C1C' },

  // List & Card
  listContent: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 40 },
  card: {
    backgroundColor: '#FFF',
    padding: 14,
    borderRadius: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  cardTop: { flexDirection: 'row', alignItems: 'center' },
  iconBg: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#EFF6FF',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  iconBgWarn: { backgroundColor: '#FFFBEB' },
  iconBgDanger: { backgroundColor: '#FEF2F2' },

  details: { flex: 1, marginRight: 10 },
  itemName: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  itemSub: { fontSize: 12, color: '#64748B', fontWeight: '600', marginTop: 2 },
  valueSub: { fontSize: 12, color: '#475569', fontWeight: '700', marginTop: 3 },

  stockTag: {
    alignItems: 'flex-end',
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    minWidth: 68,
  },
  stockTagWarn: { backgroundColor: '#FFFBEB' },
  stockTagDanger: { backgroundColor: '#FEF2F2' },
  stockText: { fontSize: 18, fontWeight: '900', color: '#2563EB' },
  unitText: { fontSize: 11, color: '#64748B', marginTop: 1, fontWeight: '700' },

  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  badgeDanger: { backgroundColor: '#FEE2E2' },
  badgeWarn: { backgroundColor: '#FEF3C7' },
  badgeNeutral: { backgroundColor: '#F1F5F9' },
  badgeText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.3 },
  textDanger: { color: '#DC2626' },
  textWarn: { color: '#D97706' },
  textNeutral: { color: '#475569' },

  emptyCard: { padding: 40, alignItems: 'center', justifyContent: 'center', marginTop: 40 },
  emptyText: { color: '#94A3B8', fontSize: 15, marginTop: 12, fontWeight: '500', textAlign: 'center' },
});