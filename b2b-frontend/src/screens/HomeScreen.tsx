import React, { useState, useEffect, useRef, useContext, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  FlatList,
  ScrollView,
  StyleSheet,
  Animated,
  Dimensions,
  ActivityIndicator,
  TouchableOpacity,
  TextInput,
  Image,
  Pressable,
  RefreshControl,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { AuthContext } from '../context/AuthContext';
import apiClient from '../api/client';
import Header from '../components/Header';
import Sidebar from '../components/Sidebar';

const { width } = Dimensions.get('window');

// Verify this matches your toggleFavoriteProperty route in properties.routes.js
const FAVORITE_PROPERTY_ENDPOINT = (id: string) => `/properties/${id}/favorite`;

const PRODUCT_CATEGORIES = ['All', 'Grains', 'Pulses', 'Oilseeds', 'Vegetables', 'Spices'];
const PROPERTY_LISTING_FILTERS = ['All', 'For Rent', 'For Lease', 'For Sale'] as const;

const CATEGORY_ICONS: Record<string, string> = {
  All: 'apps',
  Grains: 'grain',
  Pulses: 'seed-outline',
  Oilseeds: 'oil',
  Vegetables: 'food-apple-outline',
  Spices: 'shaker-outline',
};

type SortMode = 'LATEST' | 'PRICE_ASC' | 'PRICE_DESC' | 'STOCK_DESC';

const SORT_LABELS: Record<SortMode, string> = {
  LATEST: 'Latest',
  PRICE_ASC: 'Price: Low',
  PRICE_DESC: 'Price: High',
  STOCK_DESC: 'Most Stock',
};

const SERVER_ORIGIN = (apiClient.defaults.baseURL || '').replace(/\/api\/?$/, '');

const resolveImageUrl = (uri?: string | null): string | null => {
  if (!uri) return null;
  if (/^https?:\/\//i.test(uri)) return uri;
  if (!SERVER_ORIGIN) return uri;
  return `${SERVER_ORIGIN}${uri.startsWith('/') ? '' : '/'}${uri}`;
};

// Supports both AI controller schema (mandi_grade / estimated_moisture) and seed schema (grade / moistureEstimatePercent)
const extractQualityBadge = (report: any): string | null => {
  if (!report || typeof report !== 'object') return null;
  const grade = report.mandi_grade || report.grade;
  const moisture =
    report.estimated_moisture !== undefined
      ? String(report.estimated_moisture)
      : report.moistureEstimatePercent !== undefined
        ? `${report.moistureEstimatePercent}%`
        : null;
  if (!grade && !moisture) return null;
  return [grade, moisture ? `${moisture} moist.` : null].filter(Boolean).join(' • ');
};

// ─── Sub-components ───────────────────────────────────────────────────────────

const CategoryPill = ({
  label,
  icon,
  active,
  onPress,
}: {
  label: string;
  icon: string;
  active: boolean;
  onPress: () => void;
}) => (
  <Pressable onPress={onPress} style={[styles.pill, active && styles.pillActive]}>
    <MaterialCommunityIcons
      name={icon as any}
      size={14}
      color={active ? '#fff' : '#64748b'}
      style={{ marginRight: 5 }}
    />
    <Text style={[styles.pillText, active && styles.pillTextActive]}>{label}</Text>
  </Pressable>
);

const PropertyCard = ({
  prop,
  onPress,
  onToggleFavorite,
}: {
  prop: any;
  onPress: () => void;
  onToggleFavorite: (id: string) => void;
}) => {
  const scale = useRef(new Animated.Value(1)).current;
  const pressIn = () =>
    Animated.spring(scale, { toValue: 0.97, useNativeDriver: true, speed: 50, bounciness: 3 }).start();
  const pressOut = () =>
    Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 50, bounciness: 3 }).start();

  const isSale = prop.listingType === 'SALE';
  const coverUri = resolveImageUrl(prop.images?.[0]);
  const area = prop.areaSqFt ?? prop.area;
  const typeLabel = prop.propertyType ? String(prop.propertyType).replace(/_/g, ' ') : null;

  return (
    <Animated.View style={{ transform: [{ scale }], flex: 1 }}>
      <Pressable
        onPress={onPress}
        onPressIn={pressIn}
        onPressOut={pressOut}
        style={styles.propCard}
      >
        {coverUri ? (
          <Image source={{ uri: coverUri }} style={styles.propImage} resizeMode="cover" />
        ) : (
          <LinearGradient colors={['#0a3d2e', '#1a6b50']} style={styles.propImage}>
            <Ionicons name="business" size={34} color="rgba(255,255,255,0.45)" />
          </LinearGradient>
        )}

        <View style={[styles.propBadge, { backgroundColor: isSale ? '#b45309' : '#1d4ed8' }]}>
          <Text style={styles.propBadgeText}>FOR {prop.listingType}</Text>
        </View>

        <TouchableOpacity
          style={styles.heartBtn}
          onPress={() => onToggleFavorite(prop.id)}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons
            name={prop.isFavorited ? 'heart' : 'heart-outline'}
            size={16}
            color={prop.isFavorited ? '#ef4444' : '#fff'}
          />
        </TouchableOpacity>

        <View style={styles.propBody}>
          {typeLabel && <Text style={styles.propTypeTag}>{typeLabel}</Text>}
          <Text style={styles.propTitle} numberOfLines={1}>
            {prop.title}
          </Text>
          <View style={styles.propLocRow}>
            <Ionicons name="location-sharp" size={12} color="#059669" />
            <Text style={styles.propLoc} numberOfLines={1}>
              {prop.city}, {prop.state}
            </Text>
          </View>
          <View style={styles.propFooter}>
            <View>
              <Text style={styles.propPrice}>
                ₹{Number(prop.price || 0).toLocaleString('en-IN')}
              </Text>
              {!isSale && <Text style={styles.propPriceSub}>per month</Text>}
            </View>
            <View style={styles.propAreaChip}>
              <MaterialCommunityIcons name="ruler-square" size={12} color="#64748b" />
              <Text style={styles.propAreaText}>
                {area ? `${Number(area).toLocaleString('en-IN')} sq ft` : '—'}
              </Text>
            </View>
          </View>
        </View>
      </Pressable>
    </Animated.View>
  );
};

const ProductRow = ({ prod, onPress }: { prod: any; onPress: () => void }) => {
  const scale = useRef(new Animated.Value(1)).current;
  const pressIn = () =>
    Animated.spring(scale, { toValue: 0.98, useNativeDriver: true, speed: 50, bounciness: 3 }).start();
  const pressOut = () =>
    Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 50, bounciness: 3 }).start();

  const currentPrice = Number(prod.price || 0);
  const availableStock =
    prod.availableStock !== undefined
      ? Number(prod.availableStock)
      : Math.max(0, Number(prod.stock || 0) - Number(prod.reservedStock || 0));
  const reservedStock = Number(prod.reservedStock || 0);

  const analysis = prod.marketAnalysis || { isExpensive: false, displayMessage: 'Matches Average' };
  const isExpensive = Boolean(analysis.isExpensive);
  const trendLabel = analysis.displayMessage || 'Matches Average';
  const qualityBadge = extractQualityBadge(prod.aiQualityReport);
  const thumbUri = resolveImageUrl(prod.images?.[0]);
  const sellerLabel = prod.seller?.businessName || prod.seller?.name || 'Verified Seller';
  const locationLabel = prod.mandiName || prod.seller?.city;

  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      <Pressable
        onPress={onPress}
        onPressIn={pressIn}
        onPressOut={pressOut}
        style={styles.prodRow}
      >
        {thumbUri ? (
          <Image source={{ uri: thumbUri }} style={styles.prodThumb} resizeMode="cover" />
        ) : (
          <LinearGradient
            colors={!isExpensive ? ['#052e16', '#059669'] : ['#7c2d12', '#ea580c']}
            style={styles.prodIconBg}
          >
            <MaterialCommunityIcons name="grain" size={22} color="#fff" />
          </LinearGradient>
        )}

        <View style={styles.prodMid}>
          <Text style={styles.prodName} numberOfLines={1}>
            {prod.name}
          </Text>

          <View style={styles.prodMetaRow}>
            <View style={styles.prodCatChip}>
              <Text style={styles.prodCatText}>{prod.category}</Text>
            </View>
            <Text style={styles.prodStock}>
              {availableStock.toLocaleString('en-IN')} {prod.unit} free
            </Text>
            {reservedStock > 0 && (
              <Text style={styles.prodReserved}>
                ({reservedStock.toLocaleString('en-IN')} locked)
              </Text>
            )}
          </View>

          {qualityBadge && (
            <View style={styles.qualityChip}>
              <Ionicons name="shield-checkmark-outline" size={11} color="#047857" />
              <Text style={styles.qualityChipText} numberOfLines={1}>
                {qualityBadge}
              </Text>
            </View>
          )}

          <Text style={styles.prodSeller} numberOfLines={1}>
            {sellerLabel}
            {locationLabel ? ` • ${locationLabel}` : ''}
            {prod.seller?.averageRating > 0
              ? ` • ★ ${Number(prod.seller.averageRating).toFixed(1)}`
              : ''}
          </Text>
        </View>

        <View style={styles.prodPriceWrap}>
          <Text style={styles.prodPrice}>₹{currentPrice.toLocaleString('en-IN')}</Text>
          <Text style={styles.prodUnit}>/{prod.unit}</Text>
          <View
            style={[
              styles.trendChip,
              { backgroundColor: isExpensive ? '#fee2e2' : '#d1fae5' },
            ]}
          >
            <MaterialCommunityIcons
              name={isExpensive ? 'arrow-up-right' : 'arrow-down-right'}
              size={11}
              color={isExpensive ? '#ef4444' : '#059669'}
            />
            <Text style={[styles.trendText, { color: isExpensive ? '#ef4444' : '#059669' }]}>
              {trendLabel}
            </Text>
          </View>
        </View>
      </Pressable>
    </Animated.View>
  );
};

const EmptyState = ({ message }: { message: string }) => (
  <View style={styles.emptyWrap}>
    <MaterialCommunityIcons name="tray-remove" size={38} color="#cbd5e1" />
    <Text style={styles.emptyTitle}>Nothing here yet</Text>
    <Text style={styles.emptyText}>{message}</Text>
  </View>
);

// ─── Main Screen ──────────────────────────────────────────────────────────────

export default function MarketplaceScreen({ navigation }: any) {
  // @ts-ignore
  const { logout } = useContext(AuthContext);

  const [products, setProducts] = useState<any[]>([]);
  const [productsCursor, setProductsCursor] = useState<string | null>(null);
  const [properties, setProperties] = useState<any[]>([]);
  const [propertiesCursor, setPropertiesCursor] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'products' | 'properties'>('products');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [productCat, setProductCat] = useState('All');
  const [propListing, setPropListing] = useState<(typeof PROPERTY_LISTING_FILTERS)[number]>('All');

  const [showQuickFilters, setShowQuickFilters] = useState(false);
  const [certifiedOnly, setCertifiedOnly] = useState(false);
  const [belowAvgOnly, setBelowAvgOnly] = useState(false);
  const [storageOnly, setStorageOnly] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>('LATEST');

  const [isSidebarOpen, setSidebarOpen] = useState(false);
  const slideAnim = useRef(new Animated.Value(-width * 0.75)).current;
  const searchScale = useRef(new Animated.Value(1)).current;

  // Debounce search input before hitting server filters
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 350);
    return () => clearTimeout(timer);
  }, [search]);

  const buildProductParams = useCallback(
    (cursor?: string | null) => {
      const params: Record<string, string> = { limit: '20' };
      if (productCat !== 'All') params.category = productCat;
      if (debouncedSearch && activeTab === 'products') params.search = debouncedSearch;
      if (cursor) params.cursor = cursor;
      return params;
    },
    [productCat, debouncedSearch, activeTab]
  );

  const buildPropertyParams = useCallback(
    (cursor?: string | null) => {
      const params: Record<string, string> = { limit: '20' };
      if (propListing === 'For Rent') params.listing = 'RENT';
      else if (propListing === 'For Lease') params.listing = 'LEASE';
      else if (propListing === 'For Sale') params.listing = 'SALE';
      if (debouncedSearch && activeTab === 'properties') params.city = debouncedSearch;
      if (cursor) params.cursor = cursor;
      return params;
    },
    [propListing, debouncedSearch, activeTab]
  );

  const fetchMarketData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setErrorMsg(null);
      try {
        const [pRes, prRes] = await Promise.all([
          apiClient.get('/products', { params: buildProductParams(null) }),
          apiClient.get('/properties', { params: buildPropertyParams(null) }),
        ]);

        setProducts(pRes.data?.data ?? []);
        setProductsCursor(pRes.data?.nextCursor ?? null);
        setProperties(prRes.data?.data ?? []);
        setPropertiesCursor(prRes.data?.nextCursor ?? null);
      } catch (e: any) {
        const msg = e?.response?.data?.error || 'Could not load market data. Pull to retry.';
        setErrorMsg(msg);
        console.error('Market Fetch Error:', msg);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [buildProductParams, buildPropertyParams]
  );

  useEffect(() => {
    fetchMarketData(false);
  }, [fetchMarketData]);

  useEffect(() => {
    const unsubscribe = navigation.addListener('focus', () => {
      fetchMarketData(true);
    });
    return unsubscribe;
  }, [navigation, fetchMarketData]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchMarketData(true);
  };

  // Cursor-based infinite scroll
  const handleLoadMore = async () => {
    if (loading || loadingMore || refreshing) return;

    const nextCursor = activeTab === 'products' ? productsCursor : propertiesCursor;
    if (!nextCursor) return;

    setLoadingMore(true);
    try {
      if (activeTab === 'products') {
        const res = await apiClient.get('/products', { params: buildProductParams(nextCursor) });
        const incoming = res.data?.data ?? [];
        setProducts((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          return [...prev, ...incoming.filter((x: any) => !seen.has(x.id))];
        });
        setProductsCursor(res.data?.nextCursor ?? null);
      } else {
        const res = await apiClient.get('/properties', { params: buildPropertyParams(nextCursor) });
        const incoming = res.data?.data ?? [];
        setProperties((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          return [...prev, ...incoming.filter((x: any) => !seen.has(x.id))];
        });
        setPropertiesCursor(res.data?.nextCursor ?? null);
      }
    } catch (e: any) {
      console.warn('Load More Error:', e?.response?.data?.error || e.message);
    } finally {
      setLoadingMore(false);
    }
  };

  // Optimistic Favorite Toggle for Properties
  const handleToggleFavorite = async (propertyId: string) => {
    setProperties((prev) =>
      prev.map((p) => (p.id === propertyId ? { ...p, isFavorited: !p.isFavorited } : p))
    );
    try {
      const res = await apiClient.post(FAVORITE_PROPERTY_ENDPOINT(propertyId));
      if (typeof res.data?.isFavorited === 'boolean') {
        setProperties((prev) =>
          prev.map((p) => (p.id === propertyId ? { ...p, isFavorited: res.data.isFavorited } : p))
        );
      }
    } catch (e: any) {
      // Roll back optimistic state if request fails
      setProperties((prev) =>
        prev.map((p) => (p.id === propertyId ? { ...p, isFavorited: !p.isFavorited } : p))
      );
      Alert.alert('Favorite Error', e?.response?.data?.error || 'Could not update favorites.');
    }
  };

  const cycleSort = () => {
    const order: SortMode[] =
      activeTab === 'products'
        ? ['LATEST', 'PRICE_ASC', 'PRICE_DESC', 'STOCK_DESC']
        : ['LATEST', 'PRICE_ASC', 'PRICE_DESC'];
    const idx = order.indexOf(sortMode);
    setSortMode(order[(idx + 1) % order.length]);
  };

  const toggleSidebar = () => {
    Animated.timing(slideAnim, {
      toValue: isSidebarOpen ? -width * 0.75 : 0,
      duration: 280,
      useNativeDriver: true,
    }).start();
    setSidebarOpen((p) => !p);
  };

  // Derived filtered + sorted lists
  const visibleProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter((p) => {
      if (q) {
        const hitName = p.name?.toLowerCase().includes(q);
        const hitMandi = p.mandiName?.toLowerCase().includes(q);
        const hitSeller =
          p.seller?.businessName?.toLowerCase().includes(q) ||
          p.seller?.name?.toLowerCase().includes(q);
        if (!hitName && !hitMandi && !hitSeller) return false;
      }
      if (productCat !== 'All' && p.category?.toLowerCase() !== productCat.toLowerCase()) {
        return false;
      }
      if (certifiedOnly && !extractQualityBadge(p.aiQualityReport)) return false;
      if (belowAvgOnly && (p.marketAnalysis?.priceDifference ?? 0) >= 0) return false;
      return true;
    });

    if (sortMode === 'PRICE_ASC') return [...list].sort((a, b) => Number(a.price) - Number(b.price));
    if (sortMode === 'PRICE_DESC') return [...list].sort((a, b) => Number(b.price) - Number(a.price));
    if (sortMode === 'STOCK_DESC') {
      return [...list].sort(
        (a, b) =>
          Number(b.availableStock ?? b.stock ?? 0) - Number(a.availableStock ?? a.stock ?? 0)
      );
    }
    return list;
  }, [products, search, productCat, certifiedOnly, belowAvgOnly, sortMode]);

  const visibleProperties = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = properties.filter((p) => {
      if (q) {
        const hitTitle = p.title?.toLowerCase().includes(q);
        const hitCity = p.city?.toLowerCase().includes(q);
        const hitType = p.propertyType?.toLowerCase().includes(q);
        if (!hitTitle && !hitCity && !hitType) return false;
      }
      if (propListing === 'For Rent' && p.listingType !== 'RENT') return false;
      if (propListing === 'For Lease' && p.listingType !== 'LEASE') return false;
      if (propListing === 'For Sale' && p.listingType !== 'SALE') return false;
      if (
        storageOnly &&
        !['GODOWN', 'COLD_STORAGE', 'WAREHOUSE'].includes(String(p.propertyType || '').toUpperCase())
      ) {
        return false;
      }
      return true;
    });

    if (sortMode === 'PRICE_ASC') return [...list].sort((a, b) => Number(a.price) - Number(b.price));
    if (sortMode === 'PRICE_DESC') return [...list].sort((a, b) => Number(b.price) - Number(a.price));
    return list;
  }, [properties, search, propListing, storageOnly, sortMode]);

  const summaryStats = useMemo(() => {
    const lowestPrice = visibleProducts.length
      ? Math.min(...visibleProducts.map((p) => Number(p.price || 0)))
      : null;
    const certifiedCount = visibleProducts.filter((p) => Boolean(extractQualityBadge(p.aiQualityReport))).length;
    return { lowestPrice, certifiedCount };
  }, [visibleProducts]);

  const activeQuickFilterCount =
    activeTab === 'products'
      ? Number(certifiedOnly) + Number(belowAvgOnly)
      : Number(storageOnly);

  const searchFocusIn = () =>
    Animated.spring(searchScale, { toValue: 1.015, useNativeDriver: true, speed: 30, bounciness: 4 }).start();
  const searchFocusOut = () =>
    Animated.spring(searchScale, { toValue: 1, useNativeDriver: true, speed: 30, bounciness: 4 }).start();

  const renderListHeader = () => {
    if (activeTab === 'products') {
      return (
        <View>
          <LinearGradient colors={['#052e16', '#065f46']} style={styles.summaryStrip}>
            <View style={styles.summaryItem}>
              <Text style={styles.summaryVal}>{visibleProducts.length}</Text>
              <Text style={styles.summaryLbl}>Active Lots</Text>
            </View>
            <View style={styles.summarySep} />
            <View style={styles.summaryItem}>
              <Text style={styles.summaryVal}>
                {summaryStats.lowestPrice !== null
                  ? `₹${summaryStats.lowestPrice.toLocaleString('en-IN')}`
                  : '—'}
              </Text>
              <Text style={styles.summaryLbl}>Lowest Rate</Text>
            </View>
            <View style={styles.summarySep} />
            <View style={styles.summaryItem}>
              <Text style={[styles.summaryVal, { color: '#fbbf24' }]}>
                {summaryStats.certifiedCount}
              </Text>
              <Text style={styles.summaryLbl}>AI Certified</Text>
            </View>
          </LinearGradient>

          <View style={styles.disclaimerBox}>
            <MaterialCommunityIcons name="information-outline" size={14} color="#059669" />
            <Text style={styles.disclaimerText}>
              Rate comparisons reflect local mandi consensus. Check the AI quality grade and verify weight on delivery.
            </Text>
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.pillRow}
          >
            {PRODUCT_CATEGORIES.map((cat) => (
              <CategoryPill
                key={cat}
                label={cat}
                icon={CATEGORY_ICONS[cat] ?? 'tag-outline'}
                active={productCat === cat}
                onPress={() => setProductCat(cat)}
              />
            ))}
          </ScrollView>

          {showQuickFilters && (
            <View style={styles.quickFilterRow}>
              <TouchableOpacity
                style={[styles.quickChip, certifiedOnly && styles.quickChipActive]}
                onPress={() => setCertifiedOnly((v) => !v)}
              >
                <Ionicons
                  name="shield-checkmark-outline"
                  size={13}
                  color={certifiedOnly ? '#fff' : '#047857'}
                />
                <Text style={[styles.quickChipText, certifiedOnly && styles.quickChipTextActive]}>
                  AI Certified Only
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.quickChip, belowAvgOnly && styles.quickChipActive]}
                onPress={() => setBelowAvgOnly((v) => !v)}
              >
                <MaterialCommunityIcons
                  name="arrow-down-right"
                  size={13}
                  color={belowAvgOnly ? '#fff' : '#047857'}
                />
                <Text style={[styles.quickChipText, belowAvgOnly && styles.quickChipTextActive]}>
                  Below Avg Price
                </Text>
              </TouchableOpacity>
            </View>
          )}

          <View style={styles.resultsRow}>
            <Text style={styles.resultsText}>
              {visibleProducts.length} lot{visibleProducts.length !== 1 ? 's' : ''}
              {productCat !== 'All' ? ` in ${productCat}` : ''}
            </Text>
            <TouchableOpacity style={styles.sortBtn} onPress={cycleSort}>
              <MaterialCommunityIcons name="sort" size={14} color="#059669" />
              <Text style={styles.sortText}>{SORT_LABELS[sortMode]}</Text>
            </TouchableOpacity>
          </View>
        </View>
      );
    }

    return (
      <View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.pillRow, { marginTop: 4 }]}
        >
          {PROPERTY_LISTING_FILTERS.map((t) => (
            <CategoryPill
              key={t}
              label={t}
              icon={
                t === 'All'
                  ? 'apps'
                  : t === 'For Sale'
                    ? 'tag-outline'
                    : 'key-outline'
              }
              active={propListing === t}
              onPress={() => setPropListing(t)}
            />
          ))}
        </ScrollView>

        {showQuickFilters && (
          <View style={styles.quickFilterRow}>
            <TouchableOpacity
              style={[styles.quickChip, storageOnly && styles.quickChipActive]}
              onPress={() => setStorageOnly((v) => !v)}
            >
              <MaterialCommunityIcons
                name="warehouse"
                size={13}
                color={storageOnly ? '#fff' : '#047857'}
              />
              <Text style={[styles.quickChipText, storageOnly && styles.quickChipTextActive]}>
                Godowns &amp; Cold Storage Only
              </Text>
            </TouchableOpacity>
          </View>
        )}

        <View style={styles.resultsRow}>
          <Text style={styles.resultsText}>
            {visibleProperties.length} listing{visibleProperties.length !== 1 ? 's' : ''}
          </Text>
          <TouchableOpacity style={styles.sortBtn} onPress={cycleSort}>
            <MaterialCommunityIcons name="sort" size={14} color="#059669" />
            <Text style={styles.sortText}>{SORT_LABELS[sortMode]}</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.root}>
        <Header toggleSidebar={toggleSidebar} />

        {/* Search & Quick Filter Toggle */}
        <View style={styles.searchWrap}>
          <Animated.View style={[styles.searchBox, { transform: [{ scale: searchScale }] }]}>
            <Ionicons name="search" size={18} color="#94a3b8" style={{ marginRight: 10 }} />
            <TextInput
              style={styles.searchInput}
              placeholder={
                activeTab === 'products'
                  ? 'Search crop, mandi, seller…'
                  : 'Search city, godown, shop…'
              }
              placeholderTextColor="#94a3b8"
              value={search}
              onChangeText={setSearch}
              onFocus={searchFocusIn}
              onBlur={searchFocusOut}
            />
            {search.length > 0 && (
              <TouchableOpacity onPress={() => setSearch('')}>
                <Ionicons name="close-circle" size={18} color="#94a3b8" />
              </TouchableOpacity>
            )}
          </Animated.View>

          <TouchableOpacity
            style={[
              styles.filterBtn,
              (showQuickFilters || activeQuickFilterCount > 0) && styles.filterBtnActive,
            ]}
            onPress={() => setShowQuickFilters((v) => !v)}
          >
            <MaterialCommunityIcons
              name="tune-variant"
              size={20}
              color={showQuickFilters || activeQuickFilterCount > 0 ? '#fff' : '#059669'}
            />
            {activeQuickFilterCount > 0 && (
              <View style={styles.filterCountDot}>
                <Text style={styles.filterCountText}>{activeQuickFilterCount}</Text>
              </View>
            )}
          </TouchableOpacity>
        </View>

        {/* Primary Tabs */}
        <View style={styles.tabRow}>
          {(['products', 'properties'] as const).map((tab) => (
            <TouchableOpacity
              key={tab}
              style={[styles.tab, activeTab === tab && styles.tabActive]}
              onPress={() => {
                setActiveTab(tab);
                setSearch('');
                setSortMode('LATEST');
              }}
            >
              <MaterialCommunityIcons
                name={tab === 'products' ? 'grain' : 'warehouse'}
                size={15}
                color={activeTab === tab ? '#fff' : '#64748b'}
                style={{ marginRight: 6 }}
              />
              <Text style={[styles.tabText, activeTab === tab && styles.tabTextActive]}>
                {tab === 'products'
                  ? `Live Mandi (${products.length})`
                  : `Godowns & Shops (${properties.length})`}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Error Banner */}
        {errorMsg && (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{errorMsg}</Text>
            <TouchableOpacity onPress={() => fetchMarketData(false)}>
              <Text style={styles.retryText}>Retry</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Main Virtualized Feed */}
        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color="#059669" />
            <Text style={styles.loadingText}>Fetching market data…</Text>
          </View>
        ) : activeTab === 'products' ? (
          <FlatList
            key="products-list"
            data={visibleProducts}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => (
              <ProductRow
                prod={item}
                onPress={() => navigation.navigate('ProductDetail', { product: item })}
              />
            )}
            ListHeaderComponent={renderListHeader()}
            ListEmptyComponent={<EmptyState message="No wholesale lots match your current filters." />}
            ListFooterComponent={
              loadingMore ? (
                <ActivityIndicator color="#059669" style={{ paddingVertical: 16 }} />
              ) : (
                <View style={{ height: 48 }} />
              )
            }
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
            onEndReached={handleLoadMore}
            onEndReachedThreshold={0.4}
          />
        ) : (
          <FlatList
            key="properties-grid"
            data={visibleProperties}
            numColumns={2}
            columnWrapperStyle={styles.propColumnWrapper}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => (
              <View style={styles.propGridItem}>
                <PropertyCard
                  prop={item}
                  onPress={() => navigation.navigate('PropertyDetail', { property: item })}
                  onToggleFavorite={handleToggleFavorite}
                />
              </View>
            )}
            ListHeaderComponent={renderListHeader()}
            ListEmptyComponent={<EmptyState message="No godowns or mandi spaces available right now." />}
            ListFooterComponent={
              loadingMore ? (
                <ActivityIndicator color="#059669" style={{ paddingVertical: 16 }} />
              ) : (
                <View style={{ height: 48 }} />
              )
            }
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
            onEndReached={handleLoadMore}
            onEndReachedThreshold={0.4}
          />
        )}

        <Sidebar
          isSidebarOpen={isSidebarOpen}
          toggleSidebar={toggleSidebar}
          slideAnim={slideAnim}
          logout={logout}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f5efe6' },
  root: { flex: 1, position: 'relative', backgroundColor: '#f5efe6' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  loadingText: { color: '#94a3b8', fontSize: 13, fontWeight: '500' },

  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
    gap: 10,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    borderRadius: 14,
    paddingHorizontal: 14,
    height: 44,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  searchInput: { flex: 1, fontSize: 14, color: '#1e293b', fontWeight: '500' },
  filterBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#ecfdf5',
    borderWidth: 1,
    borderColor: '#bbf7d0',
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  filterBtnActive: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  filterCountDot: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    backgroundColor: '#f97316',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  filterCountText: { color: '#fff', fontSize: 10, fontWeight: '800' },

  tabRow: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  tab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  tabActive: { backgroundColor: '#052e16', borderColor: '#052e16' },
  tabText: { fontSize: 12, fontWeight: '700', color: '#64748b' },
  tabTextActive: { color: '#fff' },

  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#fef2f2',
    borderBottomWidth: 1,
    borderBottomColor: '#fecaca',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  errorText: { fontSize: 13, color: '#b91c1c', flex: 1, marginRight: 12 },
  retryText: { fontSize: 13, fontWeight: '800', color: '#b91c1c' },

  scrollContent: { padding: 16 },

  summaryStrip: {
    flexDirection: 'row',
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 20,
    marginBottom: 8,
    overflow: 'hidden',
  },
  summaryItem: { flex: 1, alignItems: 'center' },
  summaryVal: { color: '#fff', fontSize: 15, fontWeight: '800', letterSpacing: -0.3 },
  summaryLbl: { color: '#6ee7b7', fontSize: 10, fontWeight: '500', marginTop: 3 },
  summarySep: { width: 1, backgroundColor: 'rgba(255,255,255,0.12)' },

  disclaimerBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ecfdf5',
    padding: 10,
    borderRadius: 8,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#d1fae5',
  },
  disclaimerText: { flex: 1, fontSize: 11, color: '#047857', fontWeight: '500', lineHeight: 16 },

  pillRow: { paddingBottom: 10, gap: 8 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  pillActive: { backgroundColor: '#059669', borderColor: '#059669' },
  pillText: { fontSize: 12, fontWeight: '600', color: '#64748b' },
  pillTextActive: { color: '#fff' },

  quickFilterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  quickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: '#ecfdf5',
    borderWidth: 1,
    borderColor: '#a7f3d0',
  },
  quickChipActive: { backgroundColor: '#047857', borderColor: '#047857' },
  quickChipText: { fontSize: 11, fontWeight: '700', color: '#047857' },
  quickChipTextActive: { color: '#fff' },

  resultsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  resultsText: { fontSize: 13, color: '#64748b', fontWeight: '600' },
  sortBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ecfdf5',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: '#bbf7d0',
  },
  sortText: { fontSize: 12, color: '#059669', fontWeight: '700' },

  prodRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: 18,
    padding: 13,
    marginBottom: 12,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
    gap: 12,
  },
  prodIconBg: {
    width: 52,
    height: 52,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  prodThumb: {
    width: 52,
    height: 52,
    borderRadius: 14,
    backgroundColor: '#e2e8f0',
  },
  prodMid: { flex: 1 },
  prodName: { fontSize: 15, fontWeight: '800', color: '#1e293b', marginBottom: 4, letterSpacing: -0.1 },
  prodMetaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 4 },
  prodCatChip: {
    backgroundColor: '#f1f5f9',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  prodCatText: { fontSize: 10, color: '#475569', fontWeight: '700' },
  prodStock: { fontSize: 11, color: '#475569', fontWeight: '700' },
  prodReserved: { fontSize: 10, color: '#d97706', fontWeight: '700' },
  qualityChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    backgroundColor: '#ecfdf5',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginBottom: 4,
  },
  qualityChipText: { fontSize: 10, fontWeight: '700', color: '#047857' },
  prodSeller: { fontSize: 11, color: '#64748b', fontWeight: '500' },

  prodPriceWrap: { alignItems: 'flex-end', gap: 4 },
  prodPrice: { fontSize: 17, fontWeight: '800', color: '#1e293b', letterSpacing: -0.3 },
  prodUnit: { fontSize: 10, color: '#94a3b8', fontWeight: '500', marginTop: -4 },
  trendChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 6,
  },
  trendText: { fontSize: 10, fontWeight: '700' },

  propColumnWrapper: { justifyContent: 'space-between', marginBottom: 12 },
  propGridItem: { width: (width - 44) / 2 },
  propCard: {
    backgroundColor: '#fff',
    borderRadius: 18,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  propImage: {
    height: 110,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  propBadge: {
    position: 'absolute',
    top: 8,
    left: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  propBadgeText: { color: '#fff', fontSize: 9, fontWeight: '800', letterSpacing: 0.6 },
  heartBtn: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.35)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  propBody: { padding: 12 },
  propTypeTag: {
    fontSize: 9,
    fontWeight: '800',
    color: '#059669',
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  propTitle: { fontSize: 13, fontWeight: '800', color: '#1e293b', marginBottom: 4 },
  propLocRow: { flexDirection: 'row', alignItems: 'center', gap: 3, marginBottom: 10 },
  propLoc: { fontSize: 11, color: '#64748b', fontWeight: '500', flex: 1 },
  propFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  propPrice: { fontSize: 15, fontWeight: '800', color: '#1e293b', letterSpacing: -0.3 },
  propPriceSub: { fontSize: 9, color: '#94a3b8', fontWeight: '500' },
  propAreaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#f8fafc',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  propAreaText: { fontSize: 10, color: '#64748b', fontWeight: '600' },

  emptyWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 52,
    gap: 8,
  },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: '#94a3b8' },
  emptyText: { fontSize: 13, color: '#cbd5e1', fontWeight: '500', textAlign: 'center' },
});