import React, { useContext, useEffect, useState, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  Animated,
  Dimensions,
  Platform,
  StatusBar,
  Alert,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AuthContext } from '../context/AuthContext';
import apiClient from '../api/client';

const { width } = Dimensions.get('window');
// Matches `-width * 0.75` slideAnim in LandingScreen & MarketplaceScreen
const DRAWER_WIDTH = width * 0.75;

type Role = 'FARMER' | 'WHOLESALER' | 'RETAILER';

type BadgeKey = 'salesAction' | 'inboundActive' | 'inboxCount';

type MenuItem = {
  label: string;
  route: string;
  params?: (userId?: string) => Record<string, any> | undefined;
  icon: string;
  lib: 'ion' | 'mci';
  accent?: boolean;
  badgeKey?: BadgeKey;
  roles?: Role[];
};

type MenuSection = {
  title: string;
  items: MenuItem[];
};

// Route names preserved from your existing Navigator
const MASTER_MENU: MenuSection[] = [
  {
    title: 'COMMAND & MARKET',
    items: [
      { label: 'Trading Desk', route: 'Landing', icon: 'view-dashboard-outline', lib: 'mci' },
      { label: 'District Mandi', route: 'Marketplace', icon: 'storefront-outline', lib: 'mci' },
      { label: 'MandiBrain AI', route: 'Chat', icon: 'robot-outline', lib: 'mci' },
      { label: 'Mandi Pulse', route: 'MandiPulse', icon: 'pulse', lib: 'mci' },
      { label: 'P&L & Analytics', route: 'Analytics', icon: 'chart-box-outline', lib: 'mci' },
    ],
  },
  {
    title: 'OPERATIONS & LOGISTICS',
    items: [
      {
        label: 'Enlist Commodity',
        route: 'AddProduct',
        icon: 'basket-plus-outline',
        lib: 'mci',
        accent: true,
        roles: ['FARMER', 'WHOLESALER'],
      },
      {
        label: 'Sales & Dispatches',
        route: 'SellerSales',
        icon: 'truck-delivery-outline',
        lib: 'mci',
        badgeKey: 'salesAction',
        roles: ['FARMER', 'WHOLESALER'],
      },
      {
        label: 'Inbound Purchases',
        route: 'BuyerOrders',
        icon: 'package-variant-closed',
        lib: 'mci',
        badgeKey: 'inboundActive',
        roles: ['WHOLESALER', 'RETAILER'],
      },
      {
        label: 'Quality Check',
        route: 'Quality',
        icon: 'check-decagram-outline',
        lib: 'mci',
        roles: ['RETAILER'],
      },
      {
        label: 'Shop Inventory',
        route: 'Inventory',
        icon: 'warehouse',
        lib: 'mci',
        roles: ['FARMER', 'WHOLESALER', 'RETAILER'],
      },
      {
        label: 'List Godown / Shop',
        route: 'AddProperty',
        icon: 'office-building-plus-outline',
        lib: 'mci',
        roles: ['FARMER', 'WHOLESALER', 'RETAILER'],
      },
    ],
  },
  {
    title: 'FINANCE & KHATA',
    items: [
      {
        label: 'Digital Khata',
        route: 'Khata',
        icon: 'book-open-page-variant-outline',
        lib: 'mci',
        roles: ['FARMER', 'WHOLESALER', 'RETAILER'],
      },
      {
        label: 'Master Ledger & PDF',
        route: 'Ledger',
        icon: 'file-document-outline',
        lib: 'mci',
        roles: ['FARMER', 'WHOLESALER', 'RETAILER'],
      },
    ],
  },
  {
    title: 'COMMUNICATIONS & ACCOUNT',
    items: [
      { label: 'Price Negotiations', route: 'Negotiations', icon: 'handshake-outline', lib: 'mci' },
      {
        label: 'Trade Inbox',
        route: 'InboxScreen',
        icon: 'chatbubbles-outline',
        lib: 'ion',
        badgeKey: 'inboxCount',
      },
      {
        label: 'Ratings & Reviews',
        route: 'MyReviews',
        params: (userId) => (userId ? { targetUserId: userId } : undefined),
        icon: 'star-outline',
        lib: 'mci',
      },
      { label: 'Saved Spaces', route: 'Favourites', icon: 'heart-outline', lib: 'mci' },
      { label: 'Settings', route: 'Settings', icon: 'cog-outline', lib: 'mci' },
    ],
  },
];

const normalizeRole = (raw?: string): Role => {
  const upper = String(raw || '').toUpperCase();
  if (upper === 'WHOLESALER' || upper === 'RETAILER' || upper === 'FARMER') {
    return upper;
  }
  return 'FARMER';
};

const getDynamicMenu = (userRole: Role): MenuSection[] =>
  MASTER_MENU.map((section) => ({
    ...section,
    items: section.items.filter((item) => !item.roles || item.roles.includes(userRole)),
  })).filter((section) => section.items.length > 0);

const MenuRow = ({
  item,
  active,
  badgeCount,
  onPress,
}: {
  item: MenuItem;
  active: boolean;
  badgeCount?: number;
  onPress: () => void;
}) => {
  const iconColor = active ? '#059669' : item.accent ? '#059669' : '#475569';

  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.72}
      style={[styles.menuRow, active && styles.menuRowActive]}
    >
      {active && <View style={styles.activeBar} />}

      <View style={[styles.menuIconWrap, active && styles.menuIconWrapActive]}>
        {item.lib === 'mci' ? (
          <MaterialCommunityIcons name={item.icon as any} size={19} color={iconColor} />
        ) : (
          <Ionicons name={item.icon as any} size={19} color={iconColor} />
        )}
      </View>

      <Text
        style={[
          styles.menuRowText,
          active && styles.menuRowTextActive,
          item.accent && !active && styles.menuRowTextAccent,
        ]}
        numberOfLines={1}
      >
        {item.label}
      </Text>

      {badgeCount !== undefined && badgeCount > 0 && (
        <View style={[styles.badge, item.badgeKey === 'salesAction' && styles.badgeUrgent]}>
          <Text style={styles.badgeText}>{badgeCount > 99 ? '99+' : badgeCount}</Text>
        </View>
      )}
    </TouchableOpacity>
  );
};

export default function Sidebar({
  isSidebarOpen,
  toggleSidebar,
  slideAnim,
  logout,
}: {
  isSidebarOpen: boolean;
  toggleSidebar: () => void;
  slideAnim: Animated.Value;
  logout: () => void;
}) {
  const navigation = useNavigation<any>();
  const route = useRoute();
  // @ts-ignore
  const { user } = useContext(AuthContext);
  const insets = useSafeAreaInsets();

  const currentRole = normalizeRole(user?.role);
  const userId = user?.id || user?.userId;
  const dynamicMenu = useMemo(() => getDynamicMenu(currentRole), [currentRole]);

  const [shouldRender, setShouldRender] = useState(isSidebarOpen);
  const [liveCounts, setLiveCounts] = useState<Partial<Record<BadgeKey, number>>>({});

  // Defer unmount until close animation finishes
  useEffect(() => {
    if (isSidebarOpen) {
      setShouldRender(true);
    } else {
      const t = setTimeout(() => setShouldRender(false), 300);
      return () => clearTimeout(t);
    }
  }, [isSidebarOpen]);

  // Fetch real live badge counts only when drawer opens
  useEffect(() => {
    if (!isSidebarOpen || !userId) return;
    let active = true;

    const loadLiveCounts = async () => {
      const [salesRes, ordersRes, inboxRes] = await Promise.allSettled([
        currentRole !== 'RETAILER'
          ? apiClient.get('/shipments/my-sales')
          : Promise.resolve({ data: { data: [] } }),
        currentRole !== 'FARMER'
          ? apiClient.get('/shipments/my-orders')
          : Promise.resolve({ data: { data: [] } }),
        apiClient.get('/chat/inbox', { params: { limit: '20' } }),
      ]);

      if (!active) return;

      const sales =
        salesRes.status === 'fulfilled' && Array.isArray(salesRes.value.data?.data)
          ? salesRes.value.data.data
          : [];
      const orders =
        ordersRes.status === 'fulfilled' && Array.isArray(ordersRes.value.data?.data)
          ? ordersRes.value.data.data
          : [];
      const inbox =
        inboxRes.status === 'fulfilled' && Array.isArray(inboxRes.value.data?.data)
          ? inboxRes.value.data.data
          : [];

      const salesAction = sales.filter(
        (s: any) =>
          s.status === 'PENDING' ||
          s.status === 'CREDIT_HOLD' ||
          s.status === 'WEIGHBRIDGE_CHECK' ||
          (s.adjustments || []).some((a: any) => a.status === 'PROPOSED')
      ).length;

      const inboundActive = orders.filter((o: any) =>
        ['CREDIT_HOLD', 'IN_TRANSIT', 'WEIGHBRIDGE_CHECK'].includes(o.status)
      ).length;

      setLiveCounts({
        salesAction,
        inboundActive,
        inboxCount: inbox.length,
      });
    };

    loadLiveCounts();
    return () => {
      active = false;
    };
  }, [isSidebarOpen, userId, currentRole]);

  const topPad =
    Math.max(insets.top, Platform.OS === 'android' ? StatusBar.currentHeight ?? 0 : 0) + 14;

  const navigate = (item: MenuItem) => {
    toggleSidebar();
    const params = item.params ? item.params(userId) : undefined;
    if (params) {
      navigation.navigate(item.route, params);
    } else {
      navigation.navigate(item.route);
    }
  };

  const confirmLogout = () => {
    Alert.alert('Sign Out', 'Log out of your DukaanSetu trade account on this device?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out',
        style: 'destructive',
        onPress: () => {
          toggleSidebar();
          logout();
        },
      },
    ]);
  };

  const handleSupport = () => {
    Alert.alert(
      'DukaanSetu Trade Desk Support',
      'For Khata reconciliation, weighbridge disputes, or account verification, reach out via your district mandi coordinator or Settings.'
    );
  };

  const displayName = user?.businessName || user?.name || 'Trade Account';
  const initials = displayName
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((w: string) => w[0])
    .join('')
    .toUpperCase();

  const avgRating = Number(user?.averageRating ?? 0);
  const totalReviews = Number(user?.totalReviews ?? 0);

  return (
    <>
      {isSidebarOpen && (
        <TouchableOpacity
          style={styles.overlay}
          activeOpacity={1}
          onPress={toggleSidebar}
        />
      )}

      {shouldRender && (
        <Animated.View style={[styles.drawer, { transform: [{ translateX: slideAnim }] }]}>
          {/* ── Institutional Navy Masthead ── */}
          <View style={[styles.drawerHeader, { paddingTop: topPad }]}>
            <View style={styles.headerTopRow}>
              <View style={styles.brandTag}>
                <View style={styles.liveDot} />
                <Text style={styles.brandTagText}>DUKAANSETU B2B</Text>
              </View>
              <TouchableOpacity style={styles.closeBtn} onPress={toggleSidebar}>
                <Ionicons name="close" size={18} color="#94A3B8" />
              </TouchableOpacity>
            </View>

            <View style={styles.profileRow}>
              <View style={styles.avatarBox}>
                <Text style={styles.avatarText}>{initials || 'DS'}</Text>
              </View>

              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.headerName} numberOfLines={1}>
                  {displayName}
                </Text>
                {user?.businessName && user?.name && user.businessName !== user.name ? (
                  <Text style={styles.headerSub} numberOfLines={1}>
                    {user.name}
                  </Text>
                ) : null}
                <View style={styles.roleChip}>
                  <Text style={styles.roleChipText}>{currentRole}</Text>
                </View>
              </View>
            </View>

            {/* Real Account Identity Strip (No Fabricated Revenue) */}
            <View style={styles.metaStrip}>
              <View style={styles.metaCol}>
                <Text style={styles.metaLabel}>DISTRICT HUB</Text>
                <Text style={styles.metaValue} numberOfLines={1}>
                  {user?.city || 'Not Set'}
                </Text>
              </View>
              <View style={styles.metaSep} />
              <TouchableOpacity
                style={styles.metaCol}
                onPress={() => {
                  toggleSidebar();
                  if (userId) navigation.navigate('MyReviews', { targetUserId: userId });
                }}
              >
                <Text style={styles.metaLabel}>TRADE SCORE</Text>
                <View style={styles.scoreRow}>
                  <Ionicons name="star" size={12} color="#FBBF24" />
                  <Text style={styles.metaValue}>
                    {avgRating > 0 ? `${avgRating.toFixed(1)} (${totalReviews})` : 'New'}
                  </Text>
                </View>
              </TouchableOpacity>
            </View>
          </View>

          {/* ── Role-Filtered Navigation ── */}
          <ScrollView
            style={styles.menuScroll}
            contentContainerStyle={styles.menuContent}
            showsVerticalScrollIndicator={false}
          >
            {dynamicMenu.map((section) => (
              <View key={section.title}>
                <Text style={styles.sectionLabel}>{section.title}</Text>
                {section.items.map((item) => (
                  <MenuRow
                    key={item.label}
                    item={item}
                    active={route.name === item.route}
                    badgeCount={item.badgeKey ? liveCounts[item.badgeKey] : undefined}
                    onPress={() => navigate(item)}
                  />
                ))}
              </View>
            ))}
            <View style={{ height: 16 }} />
          </ScrollView>

          {/* ── Footer ── */}
          <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom + 10, 18) }]}>
            <TouchableOpacity style={styles.helpRow} onPress={handleSupport}>
              <Ionicons name="help-circle-outline" size={19} color="#64748B" />
              <Text style={styles.helpText}>Trade Desk Support</Text>
            </TouchableOpacity>

            <View style={styles.footerDivider} />

            <TouchableOpacity style={styles.logoutRow} onPress={confirmLogout}>
              <View style={styles.logoutIconWrap}>
                <Ionicons name="log-out-outline" size={18} color="#DC2626" />
              </View>
              <Text style={styles.logoutText}>Sign Out</Text>
              <Ionicons
                name="chevron-forward"
                size={15}
                color="#DC2626"
                style={{ marginLeft: 'auto' }}
              />
            </TouchableOpacity>
          </View>
        </Animated.View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    zIndex: 10,
  },
  drawer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: DRAWER_WIDTH,
    backgroundColor: '#F3F5F8',
    zIndex: 20,
    elevation: 20,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 18,
    shadowOffset: { width: 6, height: 0 },
  },

  // ── Header ──
  drawerHeader: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 16,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#1E293B',
  },
  headerTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  brandTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#1E293B',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#10B981' },
  brandTagText: { color: '#E2E8F0', fontSize: 10, fontWeight: '800', letterSpacing: 0.8 },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: '#1E293B',
    justifyContent: 'center',
    alignItems: 'center',
  },

  profileRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 14 },
  avatarBox: {
    width: 46,
    height: 46,
    borderRadius: 12,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarText: { color: '#34D399', fontSize: 16, fontWeight: '800' },
  headerName: { color: '#FFFFFF', fontSize: 15, fontWeight: '800', letterSpacing: -0.2 },
  headerSub: { color: '#94A3B8', fontSize: 11, fontWeight: '500', marginTop: 1 },
  roleChip: {
    alignSelf: 'flex-start',
    marginTop: 5,
    backgroundColor: 'rgba(16, 185, 129, 0.15)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
  },
  roleChipText: { color: '#6EE7B7', fontSize: 9, fontWeight: '800', letterSpacing: 0.6 },

  metaStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1E293B',
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: '#334155',
  },
  metaCol: { flex: 1 },
  metaSep: { width: 1, height: 24, backgroundColor: '#334155', marginHorizontal: 10 },
  metaLabel: { color: '#94A3B8', fontSize: 9, fontWeight: '800', letterSpacing: 0.5 },
  metaValue: { color: '#FFFFFF', fontSize: 12, fontWeight: '700', marginTop: 2 },
  scoreRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },

  // ── Menu ──
  menuScroll: { flex: 1 },
  menuContent: { paddingTop: 6, paddingBottom: 8 },
  sectionLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 1,
    marginTop: 16,
    marginBottom: 5,
    paddingHorizontal: 16,
  },

  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 9,
    paddingHorizontal: 12,
    marginHorizontal: 10,
    borderRadius: 10,
    marginBottom: 2,
    position: 'relative',
  },
  menuRowActive: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  activeBar: {
    position: 'absolute',
    left: 0,
    top: '20%',
    bottom: '20%',
    width: 3,
    borderRadius: 2,
    backgroundColor: '#059669',
  },
  menuIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#E2E8F0',
    marginRight: 10,
  },
  menuIconWrapActive: { backgroundColor: '#ECFDF5' },

  menuRowText: { fontSize: 13, color: '#334155', fontWeight: '600', flex: 1 },
  menuRowTextActive: { color: '#0F172A', fontWeight: '800' },
  menuRowTextAccent: { color: '#047857', fontWeight: '700' },

  badge: {
    backgroundColor: '#0F172A',
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 6,
  },
  badgeUrgent: { backgroundColor: '#DC2626' },
  badgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },

  // ── Footer ──
  footer: {
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 6,
  },
  footerDivider: { height: 1, backgroundColor: '#F1F5F9', marginHorizontal: 16, marginVertical: 4 },
  helpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 18,
  },
  helpText: { fontSize: 13, color: '#64748B', fontWeight: '600' },

  logoutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 16,
    gap: 10,
  },
  logoutIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#FEF2F2',
    justifyContent: 'center',
    alignItems: 'center',
  },
  logoutText: { fontSize: 13, color: '#DC2626', fontWeight: '700' },
});