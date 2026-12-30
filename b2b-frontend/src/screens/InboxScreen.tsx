import React, { useState, useCallback, useContext, useMemo } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  RefreshControl,
  TextInput,
  ListRenderItemInfo,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { AuthContext } from '../context/AuthContext';
import apiClient from '../api/client';

export type MessageType = 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'SYSTEM';

export interface UserSummary {
  id: string;
  name: string;
  businessName?: string | null;
  role?: string;
}

export interface ProductSummary {
  id?: string;
  name: string;
  price?: number;
  unit?: string;
}

export interface MessagePreview {
  id?: string;
  senderId?: string | null;
  type: MessageType;
  text: string;
  createdAt: string;
}

export interface InboxRoom {
  id: string;
  buyerId?: string;
  sellerId?: string;
  buyer?: UserSummary | null;
  seller?: UserSummary | null;
  otherParty?: UserSummary | null;
  product?: ProductSummary | null;
  messages?: MessagePreview[];
  lastMessage?: MessagePreview | null;
  updatedAt?: string;
}

interface InboxApiResponse {
  status: string;
  results?: number;
  nextCursor?: string | null;
  data: InboxRoom[];
  error?: string;
}

const formatRelativeTime = (iso?: string): string => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';

  const now = new Date();
  const isSameDay =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();

  if (isSameDay) {
    return date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  }

  const diffDays = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) {
    return date.toLocaleDateString('en-IN', { weekday: 'short' });
  }
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
};

const resolveOtherParty = (room: InboxRoom, currentUserId?: string | null): UserSummary | null => {
  if (room.otherParty) return room.otherParty;
  const isMeBuyer =
    Boolean(currentUserId) &&
    (room.buyerId === currentUserId || room.buyer?.id === currentUserId);
  return (isMeBuyer ? room.seller : room.buyer) ?? null;
};

const formatMessagePreview = (
  msg: MessagePreview | null | undefined,
  currentUserId?: string | null
): string => {
  if (!msg) return 'No messages yet';

  const prefix =
    currentUserId && msg.senderId === currentUserId && msg.type !== 'SYSTEM' ? 'You: ' : '';

  if (msg.type === 'IMAGE') return `${prefix}Photo`;
  if (msg.type === 'DOCUMENT') return `${prefix}Document`;
  if (msg.type === 'SYSTEM') return msg.text || 'System update';
  return `${prefix}${msg.text}`;
};

export default function InboxScreen({ navigation }: any) {
  // @ts-ignore
  const { user } = useContext(AuthContext);
  const currentUserId: string | null = user?.id || user?.userId || null;

  const [inbox, setInbox] = useState<InboxRoom[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const fetchInbox = useCallback(
    async ({ silent = false, cursor = null }: { silent?: boolean; cursor?: string | null } = {}) => {
      const isPagination = Boolean(cursor);
      if (isPagination) setLoadingMore(true);
      else if (!silent) setLoading(true);
      setErrorMsg(null);

      try {
        const response = await apiClient.get<InboxApiResponse>('/chat/inbox', {
          params: { limit: 20, ...(cursor ? { cursor } : {}) },
        });

        if (response.data?.status === 'success') {
          const incoming = Array.isArray(response.data.data) ? response.data.data : [];
          setNextCursor(response.data.nextCursor ?? null);

          if (isPagination) {
            setInbox((prev) => {
              const seen = new Set(prev.map((r) => r.id));
              return [...prev, ...incoming.filter((r) => !seen.has(r.id))];
            });
          } else {
            setInbox(incoming);
          }
        } else {
          setErrorMsg(response.data?.error || 'Could not load messages.');
        }
      } catch (error: any) {
        const msg =
          error?.response?.data?.error ||
          error?.message ||
          'Failed to load your conversations.';
        setErrorMsg(msg);
        console.error('Inbox Fetch Error:', msg);
      } finally {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
      }
    },
    []
  );

  useFocusEffect(
    useCallback(() => {
      // Avoid wiping the screen with a spinner if rooms are already loaded
      fetchInbox({ silent: inbox.length > 0 });
    }, [fetchInbox, inbox.length])
  );

  const onRefresh = () => {
    setRefreshing(true);
    fetchInbox({ silent: true, cursor: null });
  };

  const handleLoadMore = () => {
    if (loading || refreshing || loadingMore || !nextCursor) return;
    fetchInbox({ silent: true, cursor: nextCursor });
  };

  const filteredInbox = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return inbox;

    return inbox.filter((room) => {
      const other = resolveOtherParty(room, currentUserId);
      const latest = room.lastMessage ?? room.messages?.[0];
      return (
        other?.name?.toLowerCase().includes(q) ||
        other?.businessName?.toLowerCase().includes(q) ||
        room.product?.name?.toLowerCase().includes(q) ||
        latest?.text?.toLowerCase().includes(q)
      );
    });
  }, [inbox, searchQuery, currentUserId]);

  const renderInboxItem = ({ item }: ListRenderItemInfo<InboxRoom>) => {
    const otherUser = resolveOtherParty(item, currentUserId);
    const displayName = otherUser?.businessName || otherUser?.name || 'Trade Partner';
    const subName =
      otherUser?.businessName && otherUser?.name && otherUser.businessName !== otherUser.name
        ? otherUser.name
        : otherUser?.role
          ? otherUser.role.charAt(0) + otherUser.role.slice(1).toLowerCase()
          : 'Independent';

    const latestMessage = item.lastMessage ?? (item.messages?.length ? item.messages[0] : null);
    const messagePreview = formatMessagePreview(latestMessage, currentUserId);
    const timestamp = formatRelativeTime(latestMessage?.createdAt || item.updatedAt);

    return (
      <TouchableOpacity
        style={styles.roomCard}
        activeOpacity={0.75}
        onPress={() =>
          navigation.navigate('ChatScreen', {
            roomId: item.id,
            currentUserId,
            otherPartyName: displayName,
            productName: item.product?.name || undefined,
          })
        }
      >
        <View style={styles.avatarFrame}>
          <Text style={styles.avatarLetter}>
            {displayName.charAt(0).toUpperCase()}
          </Text>
        </View>

        <View style={styles.roomInfo}>
          <View style={styles.topRow}>
            <Text style={styles.userName} numberOfLines={1}>
              {displayName}
            </Text>
            {timestamp ? <Text style={styles.timeText}>{timestamp}</Text> : null}
          </View>

          <View style={styles.metaRow}>
            <Text style={styles.businessName} numberOfLines={1}>
              {subName}
            </Text>
            {item.product?.name ? (
              <View style={styles.productBadge}>
                <Text style={styles.productBadgeText} numberOfLines={1}>
                  {item.product.name}
                </Text>
              </View>
            ) : null}
          </View>

          <Text style={styles.messagePreview} numberOfLines={1}>
            {messagePreview}
          </Text>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        {navigation.canGoBack() ? (
          <TouchableOpacity style={styles.iconBtn} onPress={() => navigation.goBack()}>
            <Ionicons name="arrow-back" size={22} color="#0f172a" />
          </TouchableOpacity>
        ) : (
          <View style={styles.iconBtn} />
        )}
        <Text style={styles.headerTitle}>Messages</Text>
        <TouchableOpacity style={styles.iconBtn} onPress={onRefresh}>
          <Ionicons name="refresh-outline" size={20} color="#475569" />
        </TouchableOpacity>
      </View>

      {/* Search Bar */}
      <View style={styles.searchWrap}>
        <View style={styles.searchBox}>
          <Ionicons name="search" size={17} color="#94a3b8" style={{ marginRight: 8 }} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search buyers, sellers, or lots..."
            placeholderTextColor="#94a3b8"
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <Ionicons name="close-circle" size={18} color="#94a3b8" />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Error Banner */}
      {errorMsg && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText} numberOfLines={2}>
            {errorMsg}
          </Text>
          <TouchableOpacity onPress={() => fetchInbox({ silent: false })}>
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
          data={filteredInbox}
          keyExtractor={(item) => item.id}
          renderItem={renderInboxItem}
          contentContainerStyle={styles.listPadding}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          onEndReached={handleLoadMore}
          onEndReachedThreshold={0.4}
          ListFooterComponent={
            loadingMore ? (
              <ActivityIndicator color="#059669" style={{ paddingVertical: 14 }} />
            ) : (
              <View style={{ height: 24 }} />
            )
          }
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <Ionicons name="chatbubbles-outline" size={56} color="#cbd5e1" />
              <Text style={styles.emptyTitle}>
                {searchQuery.trim() ? 'No matching chats' : 'No active conversations'}
              </Text>
              <Text style={styles.emptyText}>
                {searchQuery.trim()
                  ? 'Try searching a different party or commodity name.'
                  : 'Start a conversation from any Mandi lot to negotiate or discuss delivery.'}
              </Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f8fafc' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  iconBtn: { width: 38, height: 38, justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontSize: 18, fontWeight: '800', color: '#0f172a' },

  searchWrap: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    paddingHorizontal: 12,
    height: 42,
  },
  searchInput: { flex: 1, fontSize: 14, color: '#0f172a' },

  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#fef2f2',
    borderBottomWidth: 1,
    borderBottomColor: '#fecaca',
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  errorText: { fontSize: 12, color: '#b91c1c', flex: 1, marginRight: 10 },
  retryText: { fontSize: 12, fontWeight: '800', color: '#b91c1c' },

  listPadding: { padding: 14, flexGrow: 1 },

  roomCard: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    padding: 13,
    borderRadius: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    alignItems: 'center',
  },
  avatarFrame: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#ecfdf5',
    borderWidth: 1,
    borderColor: '#a7f3d0',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  avatarLetter: { color: '#047857', fontSize: 19, fontWeight: '900' },

  roomInfo: { flex: 1 },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 3,
  },
  userName: { fontSize: 15, fontWeight: '800', color: '#0f172a', flex: 1, marginRight: 8 },
  timeText: { fontSize: 11, fontWeight: '600', color: '#94a3b8' },

  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 5,
  },
  businessName: { fontSize: 12, color: '#64748b', fontWeight: '600', flexShrink: 1 },
  productBadge: {
    backgroundColor: '#ecfdf5',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
    maxWidth: 130,
  },
  productBadgeText: { fontSize: 10, color: '#047857', fontWeight: '700' },

  messagePreview: { fontSize: 13, color: '#475569' },

  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 72,
    paddingHorizontal: 28,
  },
  emptyTitle: { marginTop: 14, fontSize: 16, fontWeight: '800', color: '#475569' },
  emptyText: {
    marginTop: 6,
    fontSize: 13,
    color: '#94a3b8',
    textAlign: 'center',
    lineHeight: 19,
  },
});