import React, { useState, useRef, useContext, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Animated,
  Dimensions,
  StatusBar,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { AuthContext } from '../context/AuthContext';
import apiClient from '../api/client';
import Sidebar from '../components/Sidebar';
// @ts-ignore
import { getTrustDesignation } from '../utils/helper.js';

const { width } = Dimensions.get('window');

// Same asset path used in LoginScreen & RegisterScreen
const BRAND_LOGO = require('../../assets/dukaansetu-logo.png');

const BRAND_GREEN = '#165B33';
const TERRACOTTA = '#D85130';
const SLATE_NAVY = '#0F172A';

type UserRole = 'FARMER' | 'WHOLESALER' | 'RETAILER';

// Synced with your Sidebar & Navigator route names
const ROUTES = {
  MARKETPLACE: 'Marketplace',
  PRODUCT_DETAIL: 'ProductDetail',
  ADD_PRODUCT: 'AddProduct',
  SELLER_SALES: 'SellerSales',
  BUYER_ORDERS: 'BuyerOrders',
  LIVE_TRACKING: 'LiveTracking',
  KHATA: 'Khata',
  ANALYTICS: 'Analytics',
  LEDGER: 'Ledger',
  NEGOTIATIONS: 'Negotiations',
  INBOX: 'InboxScreen',
  AI_CHAT: 'Chat',
  INVENTORY: 'Inventory',
  ADD_PROPERTY: 'AddProperty',
  MY_REVIEWS: 'MyReviews',
} as const;

interface ModuleItem {
  key: string;
  label: string;
  sub: string;
  icon: string;
  route: string;
  accent: string;
  count?: number;
  urgent?: boolean;
}

interface TriageItem {
  id: string;
  severity: 'danger' | 'warning' | 'info';
  tag: string;
  title: string;
  meta: string;
  cta: string;
  onPress: () => void;
}

interface LiveConsoleState {
  analytics: any | null;
  mySales: any[];
  myOrders: any[];
  myListings: any[];
  mandiTicker: any[];
  inboxCount: number;
  ratingStats: { averageRating: number; totalReviews: number } | null;
}

const ROLE_META: Record<UserRole, { deskLabel: string; hubRole: string }> = {
  FARMER: { deskLabel: 'PRODUCER SUPPLY DESK', hubRole: 'Verified Grower' },
  WHOLESALER: { deskLabel: 'DISTRICT WHOLESALE DESK', hubRole: 'Licensed Arhatiya / Wholesaler' },
  RETAILER: { deskLabel: 'RETAIL PROCUREMENT DESK', hubRole: 'Trade Buyer' },
};

const normalizeRole = (raw?: string): UserRole => {
  const upper = String(raw || '').toUpperCase();
  if (upper === 'WHOLESALER' || upper === 'RETAILER' || upper === 'FARMER') {
    return upper;
  }
  return 'FARMER';
};

const formatRupees = (val: unknown) =>
  `₹${Math.round(Number(val || 0)).toLocaleString('en-IN')}`;

const formatCompactRupees = (val: unknown): string => {
  const num = Number(val) || 0;
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  if (abs >= 10_000_000) return `${sign}₹${(abs / 10_000_000).toFixed(2)} Cr`;
  if (abs >= 100_000) return `${sign}₹${(abs / 100_000).toFixed(2)} L`;
  if (abs >= 10_000) return `${sign}₹${(abs / 1_000).toFixed(1)}K`;
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
};

const formatShipmentStatus = (status: string) => {
  const map: Record<string, { label: string; bg: string; fg: string }> = {
    PENDING: { label: 'PENDING DISPATCH', bg: '#FEF3C7', fg: '#B45309' },
    CREDIT_HOLD: { label: 'CREDIT HOLD', bg: '#FEE2E2', fg: '#B91C1C' },
    IN_TRANSIT: { label: 'IN TRANSIT', bg: '#DBEAFE', fg: '#1D4ED8' },
    WEIGHBRIDGE_CHECK: { label: 'WEIGHBRIDGE', bg: '#FFEDD5', fg: '#C2410C' },
    DELIVERED: { label: 'DELIVERED', bg: '#DCFCE7', fg: '#15803D' },
  };
  return map[status] || { label: status, bg: '#F1F5F9', fg: '#475569' };
};

export default function LandingScreen({ navigation }: any) {
  // @ts-ignore
  const { user, logout } = useContext(AuthContext);

  const [isSidebarOpen, setSidebarOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [consoleData, setConsoleData] = useState<LiveConsoleState>({
    analytics: null,
    mySales: [],
    myOrders: [],
    myListings: [],
    mandiTicker: [],
    inboxCount: 0,
    ratingStats: null,
  });

  const slideAnim = useRef(new Animated.Value(-width * 0.75)).current;

  const userRole = normalizeRole(user?.role);
  const roleMeta = ROLE_META[userRole];
  const userId = user?.id || user?.userId;

  const avgRating = Number(
    consoleData.ratingStats?.averageRating ?? user?.averageRating ?? 0
  );
  const totalReviews = Number(
    consoleData.ratingStats?.totalReviews ?? user?.totalReviews ?? 0
  );
  const trustBadge = getTrustDesignation(avgRating, totalReviews) || {
    title: 'New Account',
    bg: '#1E293B',
    color: '#CBD5E1',
  };

  const fetchConsole = useCallback(
    async (silent = false) => {
      if (!userId) {
        setLoading(false);
        return;
      }
      if (!silent) setLoading(true);

      const [analyticsRes, salesRes, ordersRes, listingsRes, mandiRes, inboxRes, reviewsRes] =
        await Promise.allSettled([
          apiClient.get('/analytics', { params: { period: '30d' } }),
          userRole !== 'RETAILER'
            ? apiClient.get('/shipments/my-sales')
            : Promise.resolve({ data: { data: [] } }),
          userRole !== 'FARMER'
            ? apiClient.get('/shipments/my-orders')
            : Promise.resolve({ data: { data: [] } }),
          userRole !== 'RETAILER'
            ? apiClient.get('/products/my-listings')
            : Promise.resolve({ data: { data: [] } }),
          apiClient.get('/products', { params: { limit: '6' } }),
          apiClient.get('/chat/inbox', { params: { limit: '10' } }),
          apiClient.get(`/reviews/me/${userId}`),
        ]);

      const freshRatingStats =
        reviewsRes.status === 'fulfilled' && reviewsRes.value.data?.stats
          ? {
              averageRating: Number(reviewsRes.value.data.stats.averageRating ?? 0),
              totalReviews: Number(reviewsRes.value.data.stats.totalReviews ?? 0),
            }
          : null;

      setConsoleData({
        analytics: analyticsRes.status === 'fulfilled' ? analyticsRes.value.data : null,
        mySales:
          salesRes.status === 'fulfilled' && Array.isArray(salesRes.value.data?.data)
            ? salesRes.value.data.data
            : [],
        myOrders:
          ordersRes.status === 'fulfilled' && Array.isArray(ordersRes.value.data?.data)
            ? ordersRes.value.data.data
            : [],
        myListings:
          listingsRes.status === 'fulfilled' && Array.isArray(listingsRes.value.data?.data)
            ? listingsRes.value.data.data
            : [],
        mandiTicker:
          mandiRes.status === 'fulfilled' && Array.isArray(mandiRes.value.data?.data)
            ? mandiRes.value.data.data
            : [],
        inboxCount:
          inboxRes.status === 'fulfilled' && Array.isArray(inboxRes.value.data?.data)
            ? inboxRes.value.data.data.length
            : 0,
        ratingStats: freshRatingStats,
      });

      setLastSyncedAt(new Date());
      setLoading(false);
      setRefreshing(false);
    },
    [userId, userRole]
  );

  useEffect(() => {
    fetchConsole(false);
    const unsubscribe = navigation.addListener('focus', () => {
      fetchConsole(true);
    });
    return unsubscribe;
  }, [navigation, fetchConsole]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchConsole(true);
  };

  const toggleSidebar = () => {
    Animated.timing(slideAnim, {
      toValue: isSidebarOpen ? -width * 0.75 : 0,
      duration: 240,
      useNativeDriver: true,
    }).start();
    setSidebarOpen((prev) => !prev);
  };

  // ── Derived Operational Intelligence ──
  const { triageQueue, activeOperations, modules, summary } = useMemo(() => {
    const s = consoleData.analytics?.summary || {};
    const sales = consoleData.mySales;
    const orders = consoleData.myOrders;
    const listings = consoleData.myListings;

    const sellerHolds = sales.filter((x) => x.status === 'CREDIT_HOLD');
    const sellerPending = sales.filter((x) => x.status === 'PENDING');
    const sellerWeighbridge = sales.filter((x) =>
      (x.adjustments || []).some((a: any) => a.status === 'PROPOSED')
    );
    const sellerTransit = sales.filter((x) => x.status === 'IN_TRANSIT');

    const buyerHolds = orders.filter((x) => x.status === 'CREDIT_HOLD');
    const buyerTransit = orders.filter(
      (x) => x.status === 'IN_TRANSIT' || x.status === 'WEIGHBRIDGE_CHECK'
    );

    const activeLotsCount = listings.filter(
      (p) => p.isAvailable && Number(p.availableStock ?? p.stock ?? 0) > 0
    ).length;

    // 1. Actionable Triage Queue
    const queue: TriageItem[] = [];

    if (sellerHolds.length > 0) {
      queue.push({
        id: 'seller-holds',
        severity: 'danger',
        tag: 'CREDIT CONTROL',
        title: `${sellerHolds.length} Outgoing Dispatch${sellerHolds.length > 1 ? 'es' : ''} on Hold`,
        meta:
          sellerHolds[0]?.creditHoldReason ||
          'Buyer exceeded Khata credit limit or overdue days threshold.',
        cta: 'Review',
        onPress: () => navigation.navigate(ROUTES.SELLER_SALES),
      });
    }

    if (sellerWeighbridge.length > 0) {
      queue.push({
        id: 'seller-weighbridge',
        severity: 'warning',
        tag: 'WEIGHBRIDGE CLAIM',
        title: `${sellerWeighbridge.length} Weight / Quality Cut Pending Approval`,
        meta: 'Approve to post an immutable CREDIT_ADJUSTMENT or reject to restore invoice.',
        cta: 'Inspect',
        onPress: () => navigation.navigate(ROUTES.SELLER_SALES),
      });
    }

    if (userRole !== 'RETAILER' && Number(s.overdueReceive || 0) > 0) {
      queue.push({
        id: 'overdue-recv',
        severity: 'danger',
        tag: 'OVERDUE KHATA',
        title: `${formatRupees(s.overdueReceive)} Past Due in Receivables`,
        meta: 'Settle or follow up with overdue retail accounts in Digital Khata.',
        cta: 'Collect',
        onPress: () => navigation.navigate(ROUTES.KHATA),
      });
    }

    if (buyerHolds.length > 0) {
      queue.push({
        id: 'buyer-holds',
        severity: 'danger',
        tag: 'ORDER PAUSED',
        title: `${buyerHolds.length} Purchase Order${buyerHolds.length > 1 ? 's' : ''} Blocked on Credit Hold`,
        meta: 'Clear overdue supplier bills in Khata so the wholesaler can release dispatch.',
        cta: 'View',
        onPress: () => navigation.navigate(ROUTES.BUYER_ORDERS),
      });
    }

    if (userRole === 'RETAILER' && Number(s.overduePay || 0) > 0) {
      queue.push({
        id: 'overdue-pay',
        severity: 'warning',
        tag: 'DUE PAYABLES',
        title: `${formatRupees(s.overduePay)} Overdue to Suppliers`,
        meta: 'Review aging bills in Master Ledger to avoid automatic dispatch holds.',
        cta: 'Ledger',
        onPress: () => navigation.navigate(ROUTES.LEDGER),
      });
    }

    if (sellerPending.length > 0 && queue.length < 3) {
      queue.push({
        id: 'seller-pending',
        severity: 'info',
        tag: 'DISPATCH QUEUE',
        title: `${sellerPending.length} Confirmed Order${sellerPending.length > 1 ? 's' : ''} Ready to Load`,
        meta: 'Assign truck, log outbound weighbridge weight, and run credit check.',
        cta: 'Dispatch',
        onPress: () => navigation.navigate(ROUTES.SELLER_SALES),
      });
    }

    if (buyerTransit.length > 0 && queue.length < 3) {
      const firstTruck = buyerTransit[0];
      queue.push({
        id: 'buyer-transit',
        severity: 'info',
        tag: 'INBOUND FLEET',
        title: `${buyerTransit.length} Truck${buyerTransit.length > 1 ? 's' : ''} En Route to Your Yard`,
        meta: `${firstTruck.product?.name || 'Cargo'} • ${firstTruck.vehicleNumber || 'Live GPS active'}`,
        cta: 'Track',
        onPress: () =>
          navigation.navigate(ROUTES.LIVE_TRACKING, {
            shipmentId: firstTruck.id,
            driverName: firstTruck.driverName,
            driverPhone: firstTruck.driverPhone,
            vehicleNumber: firstTruck.vehicleNumber,
            sellerId: firstTruck.sellerId,
            sellerName: firstTruck.seller?.businessName || firstTruck.seller?.name,
            dispatchedWeightKg: firstTruck.dispatchedWeightKg ?? firstTruck.quantity,
          }),
      });
    }

    // 2. Role-Specific Enterprise Modules
    const sellerActionCount = sellerHolds.length + sellerWeighbridge.length + sellerPending.length;
    let roleModules: ModuleItem[];

    if (userRole === 'WHOLESALER') {
      roleModules = [
        {
          key: 'sales',
          label: 'Dispatch & Fleet',
          sub: `${sellerTransit.length} in transit`,
          icon: 'truck-delivery-outline',
          route: ROUTES.SELLER_SALES,
          accent: SLATE_NAVY,
          count: sellerActionCount,
          urgent: sellerHolds.length > 0 || sellerWeighbridge.length > 0,
        },
        {
          key: 'khata',
          label: 'Credit & Khata',
          sub: 'Limits & FIFO receipts',
          icon: 'book-open-page-variant-outline',
          route: ROUTES.KHATA,
          accent: BRAND_GREEN,
        },
        {
          key: 'mandi',
          label: 'District Mandi',
          sub: 'Source farm lots',
          icon: 'store-outline',
          route: ROUTES.MARKETPLACE,
          accent: '#1D4ED8',
        },
        {
          key: 'enlist',
          label: 'Enlist Commodity',
          sub: `${activeLotsCount} live lots`,
          icon: 'plus-box-outline',
          route: ROUTES.ADD_PRODUCT,
          accent: TERRACOTTA,
        },
        {
          key: 'negotiations',
          label: 'Price Desk',
          sub: 'Bids & counter-offers',
          icon: 'handshake-outline',
          route: ROUTES.NEGOTIATIONS,
          accent: '#0E7490',
        },
        {
          key: 'analytics',
          label: 'P&L & Exposure',
          sub: 'Margins & risk trends',
          icon: 'chart-box-outline',
          route: ROUTES.ANALYTICS,
          accent: '#4F46E5',
        },
        {
          key: 'ledger',
          label: 'Master Ledger',
          sub: 'Audit & PDF statements',
          icon: 'file-chart-outline',
          route: ROUTES.LEDGER,
          accent: '#334155',
        },
        {
          key: 'ai',
          label: 'MandiBrain AI',
          sub: 'Khata & rate copilot',
          icon: 'brain',
          route: ROUTES.AI_CHAT,
          accent: BRAND_GREEN,
        },
      ];
    } else if (userRole === 'RETAILER') {
      roleModules = [
        {
          key: 'mandi',
          label: 'District Mandi',
          sub: 'Verified wholesale lots',
          icon: 'store-outline',
          route: ROUTES.MARKETPLACE,
          accent: BRAND_GREEN,
        },
        {
          key: 'orders',
          label: 'Inbound Orders',
          sub: `${buyerTransit.length} in transit`,
          icon: 'package-variant-closed',
          route: ROUTES.BUYER_ORDERS,
          accent: '#1D4ED8',
          count: buyerTransit.length + buyerHolds.length,
          urgent: buyerHolds.length > 0,
        },
        {
          key: 'khata',
          label: 'Supplier Khata',
          sub: 'Credit limits & dues',
          icon: 'book-open-page-variant-outline',
          route: ROUTES.KHATA,
          accent: SLATE_NAVY,
        },
        {
          key: 'negotiations',
          label: 'Price Desk',
          sub: 'Active negotiations',
          icon: 'handshake-outline',
          route: ROUTES.NEGOTIATIONS,
          accent: TERRACOTTA,
        },
        {
          key: 'ledger',
          label: 'Master Ledger',
          sub: 'To-pay & PDF bills',
          icon: 'file-chart-outline',
          route: ROUTES.LEDGER,
          accent: '#334155',
        },
        {
          key: 'inventory',
          label: 'Shop Inventory',
          sub: 'Offline stock & POS',
          icon: 'warehouse',
          route: ROUTES.INVENTORY,
          accent: '#0E7490',
        },
      ];
    } else {
      roleModules = [
        {
          key: 'enlist',
          label: 'Enlist Harvest',
          sub: `${activeLotsCount} live lots`,
          icon: 'plus-box-outline',
          route: ROUTES.ADD_PRODUCT,
          accent: BRAND_GREEN,
        },
        {
          key: 'sales',
          label: 'Dispatch & Sales',
          sub: `${sellerTransit.length} in transit`,
          icon: 'truck-delivery-outline',
          route: ROUTES.SELLER_SALES,
          accent: SLATE_NAVY,
          count: sellerActionCount,
          urgent: sellerHolds.length > 0 || sellerWeighbridge.length > 0,
        },
        {
          key: 'negotiations',
          label: 'Buyer Bids',
          sub: 'Lock rates & stock',
          icon: 'handshake-outline',
          route: ROUTES.NEGOTIATIONS,
          accent: TERRACOTTA,
        },
        {
          key: 'khata',
          label: 'Digital Khata',
          sub: 'Track collections',
          icon: 'book-open-page-variant-outline',
          route: ROUTES.KHATA,
          accent: '#1D4ED8',
        },
        {
          key: 'mandi',
          label: 'Mandi Rates',
          sub: 'District benchmark',
          icon: 'store-outline',
          route: ROUTES.MARKETPLACE,
          accent: '#0E7490',
        },
        {
          key: 'ledger',
          label: 'Master Ledger',
          sub: 'Statements & PDF',
          icon: 'file-chart-outline',
          route: ROUTES.LEDGER,
          accent: '#334155',
        },
      ];
    }

    // 3. Recent Active Shipments / Orders Feed
    const combinedOps =
      userRole === 'RETAILER'
        ? orders.map((o) => ({ ...o, _opMode: 'INBOUND' }))
        : sales.map((o) => ({ ...o, _opMode: 'OUTBOUND' }));

    return {
      triageQueue: queue,
      activeOperations: combinedOps.slice(0, 3),
      modules: roleModules,
      summary: s,
    };
  }, [consoleData, userRole, navigation]);

  const syncedTimeText = lastSyncedAt
    ? lastSyncedAt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
    : 'Syncing…';

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <StatusBar barStyle="dark-content" />
      <View style={styles.root}>
        {/* ─── SEAMLESS WHITE BRANDED TOP BAR ─── */}
        <View style={styles.topBrandBar}>
          <TouchableOpacity
            style={styles.barIconBtn}
            onPress={toggleSidebar}
            activeOpacity={0.7}
            accessibilityLabel="Open navigation menu"
          >
            <Ionicons name="menu-outline" size={24} color={SLATE_NAVY} />
          </TouchableOpacity>

          <View style={styles.barLogoFrame}>
            <Image source={BRAND_LOGO} style={styles.barLogoImage} resizeMode="contain" />
          </View>

          <View style={styles.barRightActions}>
            <TouchableOpacity
              style={styles.barIconBtn}
              onPress={() => navigation.navigate(ROUTES.AI_CHAT)}
              activeOpacity={0.7}
              accessibilityLabel="Open MandiBrain AI"
            >
              <MaterialCommunityIcons name="brain" size={20} color={BRAND_GREEN} />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.barIconBtn}
              onPress={() => navigation.navigate(ROUTES.INBOX)}
              activeOpacity={0.7}
              accessibilityLabel="Open Trade Inbox"
            >
              <Ionicons name="chatbubbles-outline" size={20} color={SLATE_NAVY} />
              {consoleData.inboxCount > 0 && (
                <View style={styles.barBadge}>
                  <Text style={styles.barBadgeText}>
                    {consoleData.inboxCount > 9 ? '9+' : consoleData.inboxCount}
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        >
          {/* ─── 1. INSTITUTIONAL COMMAND MASTHEAD & FINANCIAL LEDGER ─── */}
          <View style={styles.commandCard}>
            <View style={styles.mastheadTop}>
              <View style={styles.hubPill}>
                <View style={styles.liveDot} />
                <Text style={styles.hubPillText} numberOfLines={1}>
                  {user?.city ? `${user.city.toUpperCase()} DISTRICT` : 'DISTRICT MANDI NETWORK'}
                </Text>
              </View>
              <Text style={styles.syncText}>Synced {syncedTimeText}</Text>
            </View>

            <View style={styles.entityRow}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={styles.deskTag}>{roleMeta.deskLabel}</Text>
                <Text style={styles.entityName} numberOfLines={1}>
                  {user?.businessName || user?.name || 'Trade Account'}
                </Text>
                <Text style={styles.entitySub} numberOfLines={1}>
                  {user?.name || roleMeta.hubRole}
                  {user?.phone ? ` • ${user.phone}` : ''}
                </Text>
              </View>

              <TouchableOpacity
                style={styles.trustScoreBox}
                activeOpacity={0.8}
                onPress={() => {
                  if (userId) navigation.navigate(ROUTES.MY_REVIEWS, { targetUserId: userId });
                }}
              >
                <View style={styles.ratingInline}>
                  <Ionicons name="star" size={13} color="#FBBF24" />
                  <Text style={styles.ratingScore}>
                    {totalReviews > 0 ? avgRating.toFixed(1) : 'NEW'}
                  </Text>
                </View>
                <Text style={styles.ratingSub} numberOfLines={1}>
                  {totalReviews} {totalReviews === 1 ? 'review' : 'reviews'}
                </Text>
                <View style={styles.tierChip}>
                  <Text style={styles.tierChipText} numberOfLines={1}>
                    {trustBadge.title}
                  </Text>
                </View>
              </TouchableOpacity>
            </View>

            <View style={styles.commandDivider} />

            {loading && !consoleData.analytics ? (
              <View style={styles.commandLoader}>
                <ActivityIndicator size="small" color="#34D399" />
                <Text style={styles.commandLoaderText}>Loading ledger &amp; dispatch state…</Text>
              </View>
            ) : (
              <View style={styles.kpiStrip}>
                <TouchableOpacity
                  style={styles.kpiCell}
                  onPress={() => navigation.navigate(ROUTES.KHATA)}
                >
                  <Text style={styles.kpiLabel}>
                    {userRole === 'RETAILER' ? 'TO PAY (KHATA)' : 'RECEIVABLES'}
                  </Text>
                  <Text
                    style={[
                      styles.kpiValue,
                      userRole === 'RETAILER' && Number(summary.toPay || 0) > 0
                        ? styles.textAmberBright
                        : styles.textEmeraldBright,
                    ]}
                    numberOfLines={1}
                  >
                    {formatCompactRupees(
                      userRole === 'RETAILER' ? summary.toPay : summary.toReceive
                    )}
                  </Text>
                  <Text style={styles.kpiFoot} numberOfLines={1}>
                    {userRole === 'RETAILER'
                      ? Number(summary.overduePay || 0) > 0
                        ? `${formatCompactRupees(summary.overduePay)} overdue`
                        : 'No overdue'
                      : Number(summary.overdueReceive || 0) > 0
                        ? `${formatCompactRupees(summary.overdueReceive)} overdue`
                        : 'Within terms'}
                  </Text>
                </TouchableOpacity>

                <View style={styles.kpiDivider} />

                <TouchableOpacity
                  style={styles.kpiCell}
                  onPress={() => navigation.navigate(ROUTES.ANALYTICS)}
                >
                  <Text style={styles.kpiLabel}>
                    {userRole === 'RETAILER' ? '30D PROCUREMENT' : '30D TURNOVER'}
                  </Text>
                  <Text style={styles.kpiValue} numberOfLines={1}>
                    {formatCompactRupees(
                      userRole === 'RETAILER' ? summary.b2bProcurement : summary.totalRevenue
                    )}
                  </Text>
                  <Text style={styles.kpiFoot} numberOfLines={1}>
                    {summary.totalOrders ?? 0} settled / active
                  </Text>
                </TouchableOpacity>

                <View style={styles.kpiDivider} />

                <TouchableOpacity
                  style={styles.kpiCell}
                  onPress={() =>
                    navigation.navigate(
                      userRole === 'RETAILER' ? ROUTES.BUYER_ORDERS : ROUTES.SELLER_SALES
                    )
                  }
                >
                  <Text style={styles.kpiLabel}>
                    {userRole === 'RETAILER' ? 'PAYABLES / HOLDS' : 'STOCK / HOLDS'}
                  </Text>
                  <Text
                    style={[
                      styles.kpiValue,
                      Number(summary.creditHolds || 0) > 0 && styles.textRedBright,
                    ]}
                    numberOfLines={1}
                  >
                    {Number(summary.creditHolds || 0) > 0
                      ? `${summary.creditHolds} Hold${summary.creditHolds > 1 ? 's' : ''}`
                      : formatCompactRupees(summary.inventoryStockValue)}
                  </Text>
                  <Text style={styles.kpiFoot} numberOfLines={1}>
                    {Number(summary.pendingDispatches || 0)} pending load
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Quick Command Bar */}
            <View style={styles.commandFooter}>
              <TouchableOpacity
                style={styles.commandFooterBtn}
                onPress={() => navigation.navigate(ROUTES.LEDGER)}
              >
                <Ionicons name="document-text-outline" size={14} color="#E2E8F0" />
                <Text style={styles.commandFooterText}>Master Ledger &amp; PDF</Text>
              </TouchableOpacity>
              <View style={styles.commandFooterSep} />
              <TouchableOpacity
                style={styles.commandFooterBtn}
                onPress={() => navigation.navigate(ROUTES.INBOX)}
              >
                <Ionicons name="chatbubbles-outline" size={14} color="#E2E8F0" />
                <Text style={styles.commandFooterText}>
                  Trade Inbox{consoleData.inboxCount > 0 ? ` (${consoleData.inboxCount})` : ''}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* ─── 2. PRIORITY ACTION QUEUE (TRIAGE) ─── */}
          {triageQueue.length > 0 && (
            <View style={styles.sectionBlock}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>PRIORITY ACTIONS</Text>
                <Text style={styles.sectionCount}>{triageQueue.length} requiring attention</Text>
              </View>

              {triageQueue.map((item) => {
                const borderColor =
                  item.severity === 'danger'
                    ? '#DC2626'
                    : item.severity === 'warning'
                      ? TERRACOTTA
                      : '#2563EB';
                const tagBg =
                  item.severity === 'danger'
                    ? '#FEF2F2'
                    : item.severity === 'warning'
                      ? '#FFF7ED'
                      : '#EFF6FF';
                return (
                  <TouchableOpacity
                    key={item.id}
                    style={[styles.triageCard, { borderLeftColor: borderColor }]}
                    activeOpacity={0.8}
                    onPress={item.onPress}
                  >
                    <View style={{ flex: 1, paddingRight: 10 }}>
                      <View style={[styles.triageTag, { backgroundColor: tagBg }]}>
                        <Text style={[styles.triageTagText, { color: borderColor }]}>
                          {item.tag}
                        </Text>
                      </View>
                      <Text style={styles.triageTitle}>{item.title}</Text>
                      <Text style={styles.triageMeta} numberOfLines={2}>
                        {item.meta}
                      </Text>
                    </View>
                    <View style={styles.triageCta}>
                      <Text style={styles.triageCtaText}>{item.cta}</Text>
                      <Ionicons name="chevron-forward" size={14} color={SLATE_NAVY} />
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {/* ─── 3. ENTERPRISE OPERATIONS DOCK ─── */}
          <View style={styles.sectionBlock}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>OPERATIONS CONSOLE</Text>
              <Text style={styles.sectionCount}>{userRole}</Text>
            </View>

            <View style={styles.moduleGrid}>
              {modules.map((mod) => (
                <TouchableOpacity
                  key={mod.key}
                  style={styles.moduleCard}
                  activeOpacity={0.78}
                  onPress={() => navigation.navigate(mod.route)}
                >
                  <View style={styles.moduleTop}>
                    <View style={[styles.moduleIconBox, { backgroundColor: `${mod.accent}14` }]}>
                      <MaterialCommunityIcons
                        name={mod.icon as any}
                        size={20}
                        color={mod.accent}
                      />
                    </View>
                    {mod.count !== undefined && mod.count > 0 ? (
                      <View
                        style={[
                          styles.moduleCountBadge,
                          mod.urgent && styles.moduleCountBadgeUrgent,
                        ]}
                      >
                        <Text
                          style={[
                            styles.moduleCountText,
                            mod.urgent && styles.moduleCountTextUrgent,
                          ]}
                        >
                          {mod.count}
                        </Text>
                      </View>
                    ) : (
                      <Ionicons name="chevron-forward" size={15} color="#94A3B8" />
                    )}
                  </View>
                  <Text style={styles.moduleLabel} numberOfLines={1}>
                    {mod.label}
                  </Text>
                  <Text style={styles.moduleSub} numberOfLines={1}>
                    {mod.sub}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          {/* ─── 4. LIVE DISTRICT MANDI BOARD ─── */}
          <View style={styles.sectionBlock}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>DISTRICT MANDI BOARD</Text>
              <TouchableOpacity onPress={() => navigation.navigate(ROUTES.MARKETPLACE)}>
                <Text style={styles.sectionLink}>View All Lots →</Text>
              </TouchableOpacity>
            </View>

            {consoleData.mandiTicker.length === 0 ? (
              <View style={styles.emptyPanel}>
                <Text style={styles.emptyPanelText}>
                  No live external mandi lots available for your role right now.
                </Text>
              </View>
            ) : (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.tickerRow}
              >
                {consoleData.mandiTicker.map((lot) => {
                  const grade =
                    lot.aiQualityReport?.mandi_grade || lot.aiQualityReport?.grade || null;
                  const freeStock =
                    lot.availableStock !== undefined
                      ? lot.availableStock
                      : Math.max(0, Number(lot.stock || 0) - Number(lot.reservedStock || 0));
                  const isExpensive = Boolean(lot.marketAnalysis?.isExpensive);

                  return (
                    <TouchableOpacity
                      key={lot.id}
                      style={styles.tickerCard}
                      activeOpacity={0.8}
                      onPress={() => navigation.navigate(ROUTES.PRODUCT_DETAIL, { product: lot })}
                    >
                      <View style={styles.tickerTop}>
                        <Text style={styles.tickerCat} numberOfLines={1}>
                          {(lot.mandiName || lot.category || 'MANDI').toUpperCase()}
                        </Text>
                        {grade && (
                          <View style={styles.gradeTag}>
                            <Text style={styles.gradeTagText} numberOfLines={1}>
                              {grade}
                            </Text>
                          </View>
                        )}
                      </View>
                      <Text style={styles.tickerName} numberOfLines={1}>
                        {lot.name}
                      </Text>
                      <View style={styles.tickerPriceRow}>
                        <Text style={styles.tickerPrice}>
                          ₹{Number(lot.price || 0).toLocaleString('en-IN')}
                        </Text>
                        <Text style={styles.tickerUnit}>/{lot.unit || 'KG'}</Text>
                      </View>
                      <View style={styles.tickerFoot}>
                        <Text style={styles.tickerStock}>
                          {Number(freeStock).toLocaleString('en-IN')} {lot.unit || 'KG'} free
                        </Text>
                        {lot.marketAnalysis?.displayMessage && (
                          <Text
                            style={[
                              styles.tickerDelta,
                              { color: isExpensive ? '#DC2626' : BRAND_GREEN },
                            ]}
                            numberOfLines={1}
                          >
                            {lot.marketAnalysis.displayMessage}
                          </Text>
                        )}
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}
          </View>

          {/* ─── 5. ACTIVE DISPATCHES & RECENT TRADE LOG ─── */}
          <View style={styles.sectionBlock}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>
                {userRole === 'RETAILER' ? 'RECENT INBOUND ORDERS' : 'RECENT DISPATCH ACTIVITY'}
              </Text>
              <TouchableOpacity
                onPress={() =>
                  navigation.navigate(
                    userRole === 'RETAILER' ? ROUTES.BUYER_ORDERS : ROUTES.SELLER_SALES
                  )
                }
              >
                <Text style={styles.sectionLink}>Manage All →</Text>
              </TouchableOpacity>
            </View>

            {activeOperations.length === 0 ? (
              <View style={styles.emptyPanel}>
                <Text style={styles.emptyPanelText}>
                  No active dispatches or orders recorded yet.
                </Text>
              </View>
            ) : (
              <View style={styles.opsListCard}>
                {activeOperations.map((op, idx) => {
                  const statusMeta = formatShipmentStatus(op.status);
                  const party =
                    op._opMode === 'INBOUND'
                      ? op.seller?.businessName || op.seller?.name || 'Supplier'
                      : op.buyer?.businessName || op.buyer?.name || 'Buyer';
                  const valuePaise =
                    op.invoice?.totalPaise ??
                    (Number(op.agreedPricePaise || 0) +
                      Math.round(Number(op.transportCost || 0) * 100));

                  return (
                    <TouchableOpacity
                      key={op.id}
                      style={[
                        styles.opRow,
                        idx < activeOperations.length - 1 && styles.opRowBorder,
                      ]}
                      activeOpacity={0.75}
                      onPress={() =>
                        navigation.navigate(
                          op._opMode === 'INBOUND' ? ROUTES.BUYER_ORDERS : ROUTES.SELLER_SALES
                        )
                      }
                    >
                      <View style={{ flex: 1, paddingRight: 10 }}>
                        <Text style={styles.opTitle} numberOfLines={1}>
                          {op.product?.name || 'Commodity Lot'} ({op.quantity}{' '}
                          {op.product?.unit || 'KG'})
                        </Text>
                        <Text style={styles.opSub} numberOfLines={1}>
                          {op._opMode === 'INBOUND' ? 'From' : 'To'} {party}
                          {op.vehicleNumber ? ` • ${op.vehicleNumber}` : ''}
                        </Text>
                      </View>
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text style={styles.opAmount}>
                          {formatRupees(Number(valuePaise || 0) / 100)}
                        </Text>
                        <View style={[styles.statusChip, { backgroundColor: statusMeta.bg }]}>
                          <Text style={[styles.statusChipText, { color: statusMeta.fg }]}>
                            {statusMeta.label}
                          </Text>
                        </View>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </View>
        </ScrollView>

        <Sidebar
          slideAnim={slideAnim}
          toggleSidebar={toggleSidebar}
          logout={logout}
          isSidebarOpen={isSidebarOpen}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FFFFFF' },
  root: { flex: 1, backgroundColor: '#F3F5F8' },
  scroll: { padding: 14, paddingBottom: 42 },

  // ── Seamless Branded Top Bar (blends cleanly with white-bg logo PNG) ──
  topBrandBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  barIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  barLogoFrame: {
    width: 128,
    height: 70,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  barLogoImage: {
    width: 128,
    height: 128,
  },
  barRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  barBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    backgroundColor: TERRACOTTA,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 4,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  barBadgeText: { color: '#FFFFFF', fontSize: 9, fontWeight: '800' },

  // ── 1. Executive Command Card ──
  commandCard: {
    backgroundColor: SLATE_NAVY,
    borderRadius: 16,
    padding: 16,
    marginBottom: 18,
    borderWidth: 1,
    borderColor: '#1E293B',
  },
  mastheadTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  hubPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1E293B',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
    gap: 6,
    maxWidth: '68%',
  },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#10B981' },
  hubPillText: { color: '#E2E8F0', fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  syncText: { color: '#64748B', fontSize: 10, fontWeight: '600' },

  entityRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  deskTag: {
    color: '#34D399',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.9,
    marginBottom: 3,
  },
  entityName: { color: '#FFFFFF', fontSize: 20, fontWeight: '800', letterSpacing: -0.3 },
  entitySub: { color: '#94A3B8', fontSize: 12, fontWeight: '500', marginTop: 2 },

  trustScoreBox: {
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    alignItems: 'flex-end',
    minWidth: 94,
  },
  ratingInline: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  ratingScore: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  ratingSub: { color: '#94A3B8', fontSize: 10, fontWeight: '600', marginTop: 1 },
  tierChip: {
    marginTop: 4,
    backgroundColor: 'rgba(16,185,129,0.16)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  tierChipText: { color: '#6EE7B7', fontSize: 9, fontWeight: '800', textTransform: 'uppercase' },

  commandDivider: { height: 1, backgroundColor: '#1E293B', marginVertical: 14 },
  commandLoader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
  },
  commandLoaderText: { color: '#94A3B8', fontSize: 12, fontWeight: '600' },

  kpiStrip: { flexDirection: 'row', alignItems: 'stretch' },
  kpiCell: { flex: 1, paddingHorizontal: 4 },
  kpiDivider: { width: 1, backgroundColor: '#1E293B', marginHorizontal: 6 },
  kpiLabel: {
    color: '#94A3B8',
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  kpiValue: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  kpiFoot: { color: '#64748B', fontSize: 10, fontWeight: '600', marginTop: 3 },
  textEmeraldBright: { color: '#34D399' },
  textAmberBright: { color: '#FBBF24' },
  textRedBright: { color: '#F87171' },

  commandFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#1E293B',
  },
  commandFooterBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 4,
  },
  commandFooterSep: { width: 1, height: 18, backgroundColor: '#334155' },
  commandFooterText: { color: '#E2E8F0', fontSize: 12, fontWeight: '700' },

  // ── Shared Section Headers ──
  sectionBlock: { marginBottom: 18 },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    paddingHorizontal: 2,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#475569',
    letterSpacing: 0.8,
  },
  sectionCount: { fontSize: 11, fontWeight: '700', color: '#64748B' },
  sectionLink: { fontSize: 12, fontWeight: '800', color: BRAND_GREEN },

  // ── 2. Priority Triage Queue ──
  triageCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 13,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderLeftWidth: 4,
  },
  triageTag: {
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    marginBottom: 5,
  },
  triageTagText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.5 },
  triageTitle: { fontSize: 14, fontWeight: '800', color: SLATE_NAVY },
  triageMeta: { fontSize: 12, color: '#64748B', marginTop: 2, lineHeight: 16 },
  triageCta: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    gap: 2,
  },
  triageCtaText: { fontSize: 12, fontWeight: '800', color: SLATE_NAVY },

  // ── 3. Enterprise Operations Dock ──
  moduleGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
  },
  moduleCard: {
    width: (width - 38) / 2,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 13,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  moduleTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  moduleIconBox: {
    width: 36,
    height: 36,
    borderRadius: 9,
    justifyContent: 'center',
    alignItems: 'center',
  },
  moduleCountBadge: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#E2E8F0',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 6,
  },
  moduleCountBadgeUrgent: { backgroundColor: '#DC2626' },
  moduleCountText: { fontSize: 11, fontWeight: '800', color: SLATE_NAVY },
  moduleCountTextUrgent: { color: '#FFFFFF' },
  moduleLabel: { fontSize: 14, fontWeight: '800', color: SLATE_NAVY },
  moduleSub: { fontSize: 11, fontWeight: '500', color: '#64748B', marginTop: 2 },

  // ── 4. Live District Mandi Board ──
  tickerRow: { gap: 10, paddingRight: 6 },
  tickerCard: {
    width: 190,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  tickerTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
  },
  tickerCat: { fontSize: 9, fontWeight: '800', color: '#64748B', flex: 1 },
  gradeTag: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  gradeTagText: { fontSize: 9, fontWeight: '800', color: BRAND_GREEN },
  tickerName: { fontSize: 14, fontWeight: '800', color: SLATE_NAVY, marginBottom: 4 },
  tickerPriceRow: { flexDirection: 'row', alignItems: 'baseline', marginBottom: 8 },
  tickerPrice: {
    fontSize: 18,
    fontWeight: '900',
    color: SLATE_NAVY,
    fontVariant: ['tabular-nums'],
  },
  tickerUnit: { fontSize: 11, fontWeight: '600', color: '#64748B', marginLeft: 2 },
  tickerFoot: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 7,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    gap: 6,
  },
  tickerStock: { fontSize: 10, fontWeight: '700', color: '#475569' },
  tickerDelta: { fontSize: 10, fontWeight: '800', flexShrink: 1 },

  // ── 5. Recent Operations List ──
  opsListCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
  },
  opRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 13,
  },
  opRowBorder: { borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  opTitle: { fontSize: 13, fontWeight: '800', color: SLATE_NAVY },
  opSub: { fontSize: 11, color: '#64748B', marginTop: 2, fontWeight: '500' },
  opAmount: {
    fontSize: 13,
    fontWeight: '800',
    color: SLATE_NAVY,
    fontVariant: ['tabular-nums'],
    marginBottom: 4,
  },
  statusChip: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 5 },
  statusChipText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.3 },

  emptyPanel: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    alignItems: 'center',
  },
  emptyPanelText: { fontSize: 12, color: '#64748B', textAlign: 'center' },
});