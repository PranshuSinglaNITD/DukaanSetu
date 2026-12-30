import React, { useState, useEffect, useRef, useContext, useCallback } from 'react';
import {
  View,
  Alert,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  StyleSheet,
  Image,
  KeyboardAvoidingView,
  Platform,
  ListRenderItemInfo,
  ActivityIndicator,
  Linking,
  NativeSyntheticEvent,
  NativeScrollEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { AuthContext } from '../context/AuthContext';
import apiClient from '../api/client';
import SocketClient from '../utils/socketClient';

const SERVER_ORIGIN = (apiClient.defaults.baseURL || '').replace(/\/api\/?$/, '');

const resolveAssetUrl = (uri?: string | null): string => {
  if (!uri) return '';
  if (/^https?:\/\//i.test(uri)) return uri;
  if (!SERVER_ORIGIN) return uri;
  return `${SERVER_ORIGIN}${uri.startsWith('/') ? '' : '/'}${uri}`;
};

const getExtensionFromMime = (mimeType: string) => {
  if (mimeType.includes('png')) return 'png';
  if (mimeType.includes('webp')) return 'webp';
  return 'jpg';
};

const formatTime = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
};

export type MessageType = 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'SYSTEM';

export interface UserSummary {
  id?: string;
  name: string;
  businessName?: string | null;
  role: string;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  senderId: string | null;
  sender?: UserSummary | null;
  type: MessageType;
  text: string;
  isRead?: boolean;
  createdAt: string;
}

interface ChatScreenRouteParams {
  roomId: string;
  currentUserId?: string;
  otherPartyName?: string;
  productName?: string;
}

interface ChatScreenProps {
  route: {
    params?: ChatScreenRouteParams;
  };
  navigation: any;
}

const mergeUniqueMessages = (existing: ChatMessage[], incoming: ChatMessage[], prepend = false) => {
  const seen = new Set(existing.map((m) => m.id));
  const fresh = incoming.filter((m) => !seen.has(m.id));
  return prepend ? [...fresh, ...existing] : [...existing, ...fresh];
};

export default function HumanChatScreen({ route, navigation }: ChatScreenProps) {
  // @ts-ignore
  const { user } = useContext(AuthContext);
  const {
    roomId,
    currentUserId: paramUserId,
    otherPartyName,
    productName,
  } = route?.params || {};

  const currentUserId = paramUserId || user?.id || user?.userId;

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [inputText, setInputText] = useState('');

  const flatListRef = useRef<FlatList<ChatMessage>>(null);
  const isNearBottomRef = useRef(true);
  const hasInitialScrolledRef = useRef(false);

  const scrollToBottom = useCallback((animated = true) => {
    setTimeout(() => {
      flatListRef.current?.scrollToEnd({ animated });
    }, 60);
  }, []);

  // ==========================================
  // 1. FETCH PAGINATED CHAT HISTORY
  // ==========================================
  const fetchHistory = useCallback(
    async (cursor?: string | null) => {
      if (!roomId) return;
      const isPagination = Boolean(cursor);
      if (isPagination) setLoadingMore(true);
      else setLoadingHistory(true);
      setErrorMsg(null);

      try {
        const res = await apiClient.get(`/chat/room/${roomId}/messages`, {
          params: { limit: 50, ...(cursor ? { cursor } : {}) },
        });

        const incoming: ChatMessage[] = Array.isArray(res.data?.data) ? res.data.data : [];
        setNextCursor(res.data?.nextCursor ?? null);

        if (isPagination) {
          setMessages((prev) => mergeUniqueMessages(prev, incoming, true));
        } else {
          setMessages(incoming);
          if (!hasInitialScrolledRef.current) {
            hasInitialScrolledRef.current = true;
            scrollToBottom(false);
          }
        }
      } catch (error: any) {
        const msg =
          error?.response?.data?.error ||
          error?.message ||
          'Failed to load chat history.';
        setErrorMsg(msg);
        console.error('Chat History Error:', msg);
      } finally {
        setLoadingHistory(false);
        setLoadingMore(false);
      }
    },
    [roomId, scrollToBottom]
  );

  // ==========================================
  // 2. SOCKET LIFECYCLE (UNMOUNT-SAFE & RECONNECT-SAFE)
  // ==========================================
  useEffect(() => {
    if (!roomId) return;

    let isMounted = true;
    let boundSocket: any = null;

    const handleConnect = () => {
      if (!isMounted) return;
      setIsConnected(true);
      boundSocket?.emit('join_room', { roomId });
    };

    const handleDisconnect = () => {
      if (isMounted) setIsConnected(false);
    };

    const handleReceiveMessage = (newMessage: ChatMessage) => {
      if (!isMounted) return;
      if (newMessage?.roomId && newMessage.roomId !== roomId) return;

      setMessages((prev) => mergeUniqueMessages(prev, [newMessage], false));

      if (isNearBottomRef.current || newMessage.senderId === currentUserId) {
        scrollToBottom(true);
      }
    };

    const handleErrorStatus = (err: { message?: string }) => {
      if (!isMounted) return;
      Alert.alert('Message Failed', err?.message || 'The server rejected this message.');
    };

    SocketClient.connect()
      .then(() => {
        if (!isMounted) return;
        const activeSocket = SocketClient.getSocket();
        if (!activeSocket) return;

        boundSocket = activeSocket;
        setIsConnected(Boolean(activeSocket.connected));

        activeSocket.on('connect', handleConnect);
        activeSocket.on('disconnect', handleDisconnect);
        activeSocket.on('receive_message', handleReceiveMessage);
        activeSocket.on('error_status', handleErrorStatus);

        if (activeSocket.connected) {
          activeSocket.emit('join_room', { roomId });
        }
      })
      .catch((err) => {
        console.warn('Socket connect error:', err?.message || err);
        if (isMounted) setIsConnected(false);
      });

    hasInitialScrolledRef.current = false;
    fetchHistory(null);

    return () => {
      isMounted = false;
      if (boundSocket) {
        boundSocket.emit('leave_room', { roomId });
        boundSocket.off('connect', handleConnect);
        boundSocket.off('disconnect', handleDisconnect);
        boundSocket.off('receive_message', handleReceiveMessage);
        boundSocket.off('error_status', handleErrorStatus);
      }
    };
  }, [roomId, currentUserId, fetchHistory, scrollToBottom]);

  if (!roomId) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.fallbackCenter}>
          <Ionicons name="chatbubble-ellipses-outline" size={44} color="#94a3b8" />
          <Text style={styles.fallbackText}>Chat room reference is missing.</Text>
          <TouchableOpacity style={styles.fallbackBtn} onPress={() => navigation.goBack()}>
            <Text style={styles.fallbackBtnText}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // ==========================================
  // 3. SEND TEXT & IMAGE MESSAGES
  // ==========================================
  const ensureSocketReady = () => {
    const activeSocket = SocketClient.getSocket();
    if (!activeSocket || !activeSocket.connected) {
      Alert.alert(
        'Disconnected',
        'Cannot send message right now. Reconnecting to chat server...'
      );
      return null;
    }
    return activeSocket;
  };

  const sendTextMessage = () => {
    const trimmed = inputText.trim();
    if (!trimmed) return;

    const activeSocket = ensureSocketReady();
    if (!activeSocket) return;

    activeSocket.emit('send_message', {
      roomId,
      text: trimmed,
      type: 'TEXT',
    });
    setInputText('');
  };

  const handleImageUpload = async () => {
    if (uploadingImage) return;
    if (!ensureSocketReady()) return;

    const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permissionResult.granted) {
      Alert.alert('Permission Required', 'Allow photo library access to share images.');
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.7,
    });

    if (result.canceled || !result.assets?.[0]) return;

    const asset = result.assets[0];
    const mimeType = asset.mimeType || 'image/jpeg';
    const fileName = asset.fileName || `chat_${Date.now()}.${getExtensionFromMime(mimeType)}`;

    setUploadingImage(true);
    try {
      const formData = new FormData();
      formData.append('file', {
        uri: asset.uri,
        name: fileName,
        type: mimeType,
      } as any);

      const uploadResponse = await apiClient.post('/chat/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      const fileUrl: string | undefined = uploadResponse.data?.data?.fileUrl;
      if (!fileUrl) {
        throw new Error('Upload succeeded without returning a file URL.');
      }

      const activeSocket = ensureSocketReady();
      if (!activeSocket) return;

      activeSocket.emit('send_message', {
        roomId,
        text: fileUrl,
        type: 'IMAGE',
      });
    } catch (err: any) {
      Alert.alert(
        'Upload Failed',
        err?.response?.data?.error || err?.message || 'Could not upload image.'
      );
    } finally {
      setUploadingImage(false);
    }
  };

  const handleScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent;
    const distanceFromBottom =
      contentSize.height - (layoutMeasurement.height + contentOffset.y);
    isNearBottomRef.current = distanceFromBottom < 120;
  };

  // ==========================================
  // 4. MESSAGE RENDERER
  // ==========================================
  const renderMessageBubble = ({ item }: ListRenderItemInfo<ChatMessage>) => {
    const isMe = Boolean(currentUserId) && item.senderId === currentUserId;

    if (item.type === 'SYSTEM') {
      return (
        <View style={styles.systemBubble}>
          <Text style={styles.systemText}>{item.text}</Text>
        </View>
      );
    }

    const assetUri = item.type === 'IMAGE' || item.type === 'DOCUMENT'
      ? resolveAssetUrl(item.text)
      : '';

    return (
      <View style={[styles.bubbleContainer, isMe ? styles.myBubble : styles.theirBubble]}>
        {!isMe && item.sender?.name ? (
          <Text style={styles.senderName}>
            {item.sender.businessName || item.sender.name}
          </Text>
        ) : null}

        {item.type === 'TEXT' && (
          <Text style={[styles.messageText, isMe ? styles.myText : styles.theirText]}>
            {item.text}
          </Text>
        )}

        {item.type === 'IMAGE' && assetUri ? (
          <TouchableOpacity activeOpacity={0.9} onPress={() => Linking.openURL(assetUri)}>
            <Image source={{ uri: assetUri }} style={styles.chatImage} resizeMode="cover" />
          </TouchableOpacity>
        ) : null}

        {item.type === 'DOCUMENT' && assetUri ? (
          <TouchableOpacity
            style={[styles.docChip, isMe && styles.docChipMine]}
            onPress={() => Linking.openURL(assetUri)}
          >
            <Ionicons
              name="document-text-outline"
              size={18}
              color={isMe ? '#fff' : '#0f172a'}
            />
            <Text style={[styles.docText, isMe && styles.myText]} numberOfLines={1}>
              Open Attachment
            </Text>
          </TouchableOpacity>
        ) : null}

        <Text style={[styles.timeText, isMe ? styles.myTimeText : styles.theirTimeText]}>
          {formatTime(item.createdAt)}
        </Text>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={22} color="#0f172a" />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {otherPartyName || 'Trade Chat'}
          </Text>
          <View style={styles.statusRow}>
            <View
              style={[
                styles.statusDot,
                { backgroundColor: isConnected ? '#16a34a' : '#f59e0b' },
              ]}
            />
            <Text style={styles.headerSub} numberOfLines={1}>
              {productName
                ? `${productName} • ${isConnected ? 'Live' : 'Connecting…'}`
                : isConnected
                  ? 'Connected'
                  : 'Reconnecting…'}
            </Text>
          </View>
        </View>
        <View style={{ width: 38 }} />
      </View>

      {errorMsg && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText} numberOfLines={2}>
            {errorMsg}
          </Text>
          <TouchableOpacity onPress={() => fetchHistory(null)}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 0}
      >
        {loadingHistory ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color="#059669" />
          </View>
        ) : (
          <FlatList
            ref={flatListRef}
            data={messages}
            keyExtractor={(item) => item.id}
            renderItem={renderMessageBubble}
            contentContainerStyle={styles.listContent}
            onScroll={handleScroll}
            scrollEventThrottle={100}
            keyboardShouldPersistTaps="handled"
            ListHeaderComponent={
              nextCursor ? (
                <TouchableOpacity
                  style={styles.loadMoreBtn}
                  onPress={() => fetchHistory(nextCursor)}
                  disabled={loadingMore}
                >
                  {loadingMore ? (
                    <ActivityIndicator size="small" color="#0f172a" />
                  ) : (
                    <Text style={styles.loadMoreText}>Load Earlier Messages</Text>
                  )}
                </TouchableOpacity>
              ) : undefined
            }
            ListEmptyComponent={
              <View style={styles.emptyWrap}>
                <Ionicons name="chatbubbles-outline" size={40} color="#cbd5e1" />
                <Text style={styles.emptyText}>No messages yet. Say hello to start trading.</Text>
              </View>
            }
          />
        )}

        {/* Input Footer */}
        <View style={styles.inputContainer}>
          <TouchableOpacity
            onPress={handleImageUpload}
            style={styles.attachButton}
            activeOpacity={0.7}
            disabled={uploadingImage}
          >
            {uploadingImage ? (
              <ActivityIndicator size="small" color="#059669" />
            ) : (
              <Ionicons name="image-outline" size={24} color="#475569" />
            )}
          </TouchableOpacity>

          <TextInput
            style={styles.textInput}
            placeholder="Type a message..."
            placeholderTextColor="#94a3b8"
            value={inputText}
            onChangeText={setInputText}
            multiline
            maxLength={1000}
          />

          <TouchableOpacity
            onPress={sendTextMessage}
            style={[
              styles.sendButton,
              (!inputText.trim() || !isConnected) && styles.sendButtonDisabled,
            ]}
            activeOpacity={0.8}
            disabled={!inputText.trim() || !isConnected}
          >
            <Ionicons name="send" size={16} color="#fff" />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#fff' },
  flex: { flex: 1, backgroundColor: '#f1f5f9' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },

  fallbackCenter: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 10 },
  fallbackText: { fontSize: 15, color: '#64748b' },
  fallbackBtn: { backgroundColor: '#0f172a', paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10 },
  fallbackBtnText: { color: '#fff', fontWeight: '700' },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  backBtn: { width: 38, height: 38, justifyContent: 'center', alignItems: 'center' },
  headerCenter: { flex: 1, alignItems: 'center', paddingHorizontal: 8 },
  headerTitle: { fontSize: 16, fontWeight: '800', color: '#0f172a' },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  headerSub: { fontSize: 11, color: '#64748b', fontWeight: '600' },

  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#fef2f2',
    borderBottomWidth: 1,
    borderBottomColor: '#fecaca',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  errorText: { fontSize: 12, color: '#b91c1c', flex: 1, marginRight: 10 },
  retryText: { fontSize: 12, fontWeight: '800', color: '#b91c1c' },

  // Messages
  listContent: { padding: 14, paddingBottom: 18, flexGrow: 1 },
  loadMoreBtn: {
    alignSelf: 'center',
    backgroundColor: '#e2e8f0',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 14,
    marginBottom: 14,
  },
  loadMoreText: { fontSize: 12, fontWeight: '700', color: '#334155' },

  bubbleContainer: {
    maxWidth: '80%',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 10,
  },
  myBubble: {
    alignSelf: 'flex-end',
    backgroundColor: '#059669',
    borderBottomRightRadius: 4,
  },
  theirBubble: {
    alignSelf: 'flex-start',
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderBottomLeftRadius: 4,
  },
  senderName: { fontSize: 11, fontWeight: '700', color: '#059669', marginBottom: 3 },
  messageText: { fontSize: 15, lineHeight: 21 },
  myText: { color: '#fff' },
  theirText: { color: '#0f172a' },

  chatImage: { width: 220, height: 180, borderRadius: 10, marginTop: 2, backgroundColor: '#cbd5e1' },
  docChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#f1f5f9',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
  },
  docChipMine: { backgroundColor: 'rgba(255,255,255,0.2)' },
  docText: { fontSize: 13, fontWeight: '700', color: '#0f172a' },

  timeText: { fontSize: 10, marginTop: 4, alignSelf: 'flex-end' },
  myTimeText: { color: 'rgba(255,255,255,0.8)' },
  theirTimeText: { color: '#94a3b8' },

  systemBubble: {
    alignSelf: 'center',
    backgroundColor: '#fef3c7',
    borderWidth: 1,
    borderColor: '#fde68a',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    marginBottom: 10,
  },
  systemText: { color: '#92400e', fontSize: 12, fontWeight: '600', textAlign: 'center' },

  emptyWrap: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingTop: 60, gap: 8 },
  emptyText: { fontSize: 13, color: '#94a3b8', textAlign: 'center' },

  // Input Footer
  inputContainer: {
    flexDirection: 'row',
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: '#fff',
    alignItems: 'flex-end',
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0',
    gap: 8,
  },
  attachButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
  },
  textInput: {
    flex: 1,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingTop: Platform.OS === 'ios' ? 10 : 8,
    paddingBottom: Platform.OS === 'ios' ? 10 : 8,
    maxHeight: 110,
    color: '#0f172a',
    fontSize: 15,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#059669',
    justifyContent: 'center',
    alignItems: 'center',
  },
  sendButtonDisabled: { backgroundColor: '#cbd5e1' },
});