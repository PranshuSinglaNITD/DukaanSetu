import React, { useState, useRef, useEffect, useContext, useMemo, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Alert,
  Animated,
  Pressable,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AuthContext } from '../context/AuthContext';
import apiClient from '../api/client';

type UserRole = 'FARMER' | 'WHOLESALER' | 'RETAILER';

interface Message {
  id: string;
  text: string;
  sender: 'user' | 'ai';
  timestamp: string;
  isError?: boolean;
  retryQuery?: string;
}

interface QuickAction {
  id: string;
  icon: string;
  label: string;
  query: string;
}

const MAX_INPUT_LENGTH = 1000;
const MAX_STORED_MESSAGES = 50;

const normalizeRole = (raw?: string): UserRole => {
  const upper = String(raw || '').toUpperCase();
  if (upper === 'WHOLESALER' || upper === 'RETAILER' || upper === 'FARMER') {
    return upper;
  }
  return 'FARMER';
};

const ROLE_QUICK_ACTIONS: Record<UserRole, QuickAction[]> = {
  WHOLESALER: [
    {
      id: 'w1',
      icon: 'book-open-page-variant-outline',
      label: 'Overdue Khata',
      query: 'Who owes me overdue money in Digital Khata and what is my total receivable exposure?',
    },
    {
      id: 'w2',
      icon: 'truck-alert-outline',
      label: 'Holds & Fleet',
      query: 'Check my credit-held orders, pending dispatches, and active trucks in transit.',
    },
    {
      id: 'w3',
      icon: 'account-search-outline',
      label: 'Buyer Demands',
      query: 'Which buyers are currently requesting stock near my city?',
    },
    {
      id: 'w4',
      icon: 'scale-balance',
      label: 'Mandi Arbitrage',
      query: 'Compare live official mandi prices with current DukaanSetu listings in my district.',
    },
    {
      id: 'w5',
      icon: 'weather-lightning-rainy',
      label: 'Weather Risk',
      query: 'What is the live weather forecast and transit or storage risk for my district?',
    },
  ],
  RETAILER: [
    {
      id: 'r1',
      icon: 'book-open-page-variant-outline',
      label: 'My Dues',
      query: 'Summarize my pending Khata payables and flag any overdue supplier bills.',
    },
    {
      id: 'r2',
      icon: 'truck-delivery-outline',
      label: 'Inbound Trucks',
      query: 'Check the status of my inbound shipments and any orders on credit hold.',
    },
    {
      id: 'r3',
      icon: 'store-search-outline',
      label: 'Best Suppliers',
      query: 'Search internal DukaanSetu listings near my city with the best asking prices and free stock.',
    },
    {
      id: 'r4',
      icon: 'warehouse',
      label: 'Low Stock',
      query: 'Check my shop inventory for low stock levels or upcoming expiries.',
    },
    {
      id: 'r5',
      icon: 'chart-line',
      label: 'Mandi Rates',
      query: 'What are today’s live official mandi prices in my district?',
    },
  ],
  FARMER: [
    {
      id: 'f1',
      icon: 'chart-line',
      label: 'Mandi Rates',
      query: 'What are today’s live mandi prices in my district?',
    },
    {
      id: 'f2',
      icon: 'account-search-outline',
      label: 'Buyer Demands',
      query: 'Which buyers are currently looking to buy crops near my city?',
    },
    {
      id: 'f3',
      icon: 'book-open-page-variant-outline',
      label: 'My Collections',
      query: 'Check my pending Khata receivables and active outgoing dispatches.',
    },
    {
      id: 'f4',
      icon: 'weather-lightning-rainy',
      label: 'Weather Risk',
      query: 'What is the live weather forecast and harvest or storage risk for my district?',
    },
    {
      id: 'f5',
      icon: 'warehouse',
      label: 'My Stock',
      query: 'Review my current inventory levels and recent delivered sales.',
    },
  ],
};

const buildWelcomeMessage = (role: UserRole, name?: string, city?: string): Message => {
  const greetingName = name ? `, ${name.split(' ')[0]}` : '';
  const locText = city ? ` (${city})` : '';

  const capabilities =
    role === 'WHOLESALER'
      ? '- Audit overdue Khata receivables & buyer exposure\n- Check credit holds, pending dispatches & active trucks\n- Match live buyer demands & district mandi spreads'
      : role === 'RETAILER'
        ? '- Review pending supplier bills & overdue Khata dues\n- Track inbound trucks & credit-hold blocks\n- Compare nearby DukaanSetu lot rates, grades & stock'
        : '- Check live district mandi prices before selling\n- Find active local buyer procurement requests\n- Track pending collections, dispatches & weather risks';

  return {
    id: `welcome-${role}`,
    text: `Namaste${greetingName}. **MandiBrain Operations Assistant**${locText} is synced with your live account.\n\nAsk me to:\n${capabilities}`,
    sender: 'ai',
    timestamp: new Date().toISOString(),
  };
};

// ─── Inline Bold Parser ───────────────────────────────────────────────────────
function renderInline(line: string, boldColor: string, baseColor: string): React.ReactNode {
  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? (
      <Text key={i} style={{ fontWeight: '800', color: boldColor }}>
        {part.slice(2, -2)}
      </Text>
    ) : (
      <Text key={i} style={{ color: baseColor }}>
        {part}
      </Text>
    )
  );
}

// ─── Markdown Renderer (Headings, Bullets, Numbered Lists, Bold) ──────────────
const MarkdownText = ({ text, isUser }: { text: string; isUser: boolean }) => {
  const base = isUser ? '#F8FAFC' : '#334155';
  const bold = isUser ? '#FFFFFF' : '#0F172A';
  const bulletColor = isUser ? '#34D399' : '#059669';

  return (
    <View style={{ gap: 6 }}>
      {text.split(/\n{2,}/).map((block, bi) => {
        const lines = block.split('\n').filter((l) => l.trim().length > 0);
        if (lines.length === 0) return null;

        return (
          <View key={bi} style={{ gap: 4 }}>
            {lines.map((rawLine, li) => {
              const trimmed = rawLine.trim();

              // Heading (## or ###)
              const headingMatch = trimmed.match(/^#{1,3}\s+(.+)$/);
              if (headingMatch) {
                return (
                  <Text key={li} style={[styles.mdHeading, { color: bold }]}>
                    {headingMatch[1].replace(/\*\*/g, '')}
                  </Text>
                );
              }

              // Unordered bullet (*, -, •)
              const bulletMatch = trimmed.match(/^([*\-•])\s+(.+)$/);
              if (bulletMatch) {
                return (
                  <View key={li} style={styles.bulletRow}>
                    <View style={[styles.bulletDot, { backgroundColor: bulletColor }]} />
                    <Text style={[styles.mdBase, { color: base, flex: 1 }]}>
                      {renderInline(bulletMatch[2], bold, base)}
                    </Text>
                  </View>
                );
              }

              // Numbered list (1. ...)
              const numMatch = trimmed.match(/^(\d+\.)\s+(.+)$/);
              if (numMatch) {
                return (
                  <View key={li} style={styles.bulletRow}>
                    <Text style={[styles.numPrefix, { color: bulletColor }]}>{numMatch[1]}</Text>
                    <Text style={[styles.mdBase, { color: base, flex: 1 }]}>
                      {renderInline(numMatch[2], bold, base)}
                    </Text>
                  </View>
                );
              }

              return (
                <Text key={li} style={[styles.mdBase, { color: base }]}>
                  {renderInline(trimmed, bold, base)}
                </Text>
              );
            })}
          </View>
        );
      })}
    </View>
  );
};

// ─── Typing Indicator (Rules-of-Hooks Safe) ───────────────────────────────────
const TypingIndicator = () => {
  const dots = useRef([
    new Animated.Value(0),
    new Animated.Value(0),
    new Animated.Value(0),
  ]).current;

  useEffect(() => {
    const anims = dots.map((d, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(i * 140),
          Animated.timing(d, { toValue: -5, duration: 260, useNativeDriver: true }),
          Animated.timing(d, { toValue: 0, duration: 260, useNativeDriver: true }),
        ])
      )
    );
    anims.forEach((a) => a.start());
    return () => anims.forEach((a) => a.stop());
  }, [dots]);

  return (
    <View style={styles.typingRow}>
      <View style={styles.aiAvatar}>
        <MaterialCommunityIcons name="brain" size={14} color="#34D399" />
      </View>
      <View style={styles.typingBubble}>
        <Text style={styles.typingLabel}>Querying live account &amp; mandi data</Text>
        <View style={{ flexDirection: 'row', gap: 4 }}>
          {dots.map((d, i) => (
            <Animated.View key={i} style={[styles.dot, { transform: [{ translateY: d }] }]} />
          ))}
        </View>
      </View>
    </View>
  );
};

// ─── Message Bubble ───────────────────────────────────────────────────────────
const MessageBubble = ({
  item,
  onRetry,
  disabled,
}: {
  item: Message;
  onRetry?: (query: string) => void;
  disabled?: boolean;
}) => {
  const isAi = item.sender === 'ai';
  const time = new Date(item.timestamp).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <View style={[styles.msgRow, isAi ? styles.aiRow : styles.userRow]}>
      {isAi && (
        <View style={[styles.aiAvatar, item.isError && styles.aiAvatarError]}>
          <MaterialCommunityIcons
            name={item.isError ? 'alert-circle-outline' : 'brain'}
            size={14}
            color={item.isError ? '#DC2626' : '#34D399'}
          />
        </View>
      )}

      <View style={{ maxWidth: '84%' }}>
        <View
          style={[
            isAi ? styles.aiBubble : styles.userBubble,
            item.isError && styles.errorBubble,
          ]}
        >
          <MarkdownText text={item.text} isUser={!isAi} />

          {item.isError && item.retryQuery && onRetry ? (
            <TouchableOpacity
              style={styles.retryPill}
              onPress={() => onRetry(item.retryQuery!)}
              disabled={disabled}
            >
              <Ionicons name="refresh" size={13} color="#B91C1C" />
              <Text style={styles.retryPillText}>Retry Query</Text>
            </TouchableOpacity>
          ) : null}

          <Text style={isAi ? styles.aiTime : styles.userTime}>{time}</Text>
        </View>
      </View>
    </View>
  );
};

// ─── Main Screen ──────────────────────────────────────────────────────────────
export default function ChatScreen({ navigation }: any) {
  // @ts-ignore
  const { user } = useContext(AuthContext);
  const userId: string = user?.id || user?.userId || 'guest';
  const userRole = normalizeRole(user?.role);

  const storageKey = `@mandibrain_history_${userId}`;
  const quickActions = useMemo(() => ROLE_QUICK_ACTIONS[userRole], [userRole]);
  const welcomeMessage = useMemo(
    () => buildWelcomeMessage(userRole, user?.name, user?.city),
    [userRole, user?.name, user?.city]
  );

  const [messages, setMessages] = useState<Message[]>([welcomeMessage]);
  const [inputText, setInputText] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const flatListRef = useRef<FlatList<Message>>(null);
  const pendingResetRef = useRef<boolean>(false);
  const inFlightRef = useRef<boolean>(false);

  const persistMessages = useCallback(
    async (msgs: Message[]) => {
      const trimmed = msgs.slice(-MAX_STORED_MESSAGES);
      setMessages(trimmed);
      try {
        await AsyncStorage.setItem(storageKey, JSON.stringify(trimmed));
      } catch {
        // Non-fatal persistence error
      }
    },
    [storageKey]
  );

  useEffect(() => {
    let active = true;
    const loadUserHistory = async () => {
      try {
        const saved = await AsyncStorage.getItem(storageKey);
        if (!active) return;
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setMessages(parsed);
            return;
          }
        }
        setMessages([welcomeMessage]);
      } catch {
        if (active) setMessages([welcomeMessage]);
      }
    };
    loadUserHistory();
    return () => {
      active = false;
    };
  }, [storageKey, welcomeMessage]);

  const scrollDown = useCallback((animated = true) => {
    setTimeout(() => {
      flatListRef.current?.scrollToEnd({ animated });
    }, 80);
  }, []);

  useEffect(() => {
    scrollDown(true);
  }, [messages.length, isLoading, scrollDown]);

  const handleClear = () => {
    Alert.alert(
      'Start New Thread',
      'This clears your on-device transcript and resets MandiBrain’s conversation memory on the next message.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset Thread',
          style: 'destructive',
          onPress: async () => {
            pendingResetRef.current = true;
            await persistMessages([welcomeMessage]);
          },
        },
      ]
    );
  };

  const handleSend = async (rawText: string, isRetry = false) => {
    const trimmed = rawText.trim();
    if (!trimmed || inFlightRef.current) return;

    inFlightRef.current = true;
    setIsLoading(true);
    if (!isRetry) setInputText('');

    let nextHistory = messages;
    if (!isRetry) {
      const userMsg: Message = {
        id: `u-${Date.now()}`,
        text: trimmed,
        sender: 'user',
        timestamp: new Date().toISOString(),
      };
      nextHistory = [...messages, userMsg];
      await persistMessages(nextHistory);
    } else {
      // Remove trailing error bubble before retrying
      nextHistory = messages.filter((m, idx) => !(idx === messages.length - 1 && m.isError));
      await persistMessages(nextHistory);
    }

    try {
      const payload: { message: string; reset?: boolean } = {
        message: trimmed,
        ...(pendingResetRef.current ? { reset: true } : {}),
      };

      const res = await apiClient.post('/ai', payload);
      pendingResetRef.current = false;

      const replyText =
        typeof res.data?.reply === 'string' && res.data.reply.trim()
          ? res.data.reply.trim()
          : 'No response returned. Try rephrasing your question.';

      await persistMessages([
        ...nextHistory,
        {
          id: `a-${Date.now()}`,
          text: replyText,
          sender: 'ai',
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch (error: any) {
      const status = error?.response?.status;
      const serverMsg = error?.response?.data?.error;

      const errorText =
        serverMsg ||
        (status === 429
          ? 'MandiBrain hit the rate limit. Wait a few seconds and tap Retry.'
          : status === 503
            ? 'MandiBrain service is currently offline.'
            : 'Could not reach MandiBrain. Verify your network connection and retry.');

      await persistMessages([
        ...nextHistory,
        {
          id: `err-${Date.now()}`,
          text: errorText,
          sender: 'ai',
          timestamp: new Date().toISOString(),
          isError: true,
          retryQuery: trimmed,
        },
      ]);
    } finally {
      inFlightRef.current = false;
      setIsLoading(false);
    }
  };

  const canSend = inputText.trim().length > 0 && !isLoading;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <StatusBar barStyle="light-content" backgroundColor="#0F172A" />

      {/* ── Institutional Navy Masthead ── */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.headerBtn} onPress={() => navigation?.goBack()}>
          <Ionicons name="chevron-back" size={20} color="#E2E8F0" />
        </TouchableOpacity>

        <View style={styles.headerMid}>
          <View style={styles.brainBadge}>
            <MaterialCommunityIcons name="brain" size={18} color="#34D399" />
          </View>
          <View style={{ flexShrink: 1 }}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              MandiBrain Desk
            </Text>
            <View style={styles.onlineRow}>
              <View style={styles.onlineDot} />
              <Text style={styles.onlineText} numberOfLines={1}>
                {userRole}
                {user?.city ? ` • ${user.city.toUpperCase()}` : ' • LIVE SYNC'}
              </Text>
            </View>
          </View>
        </View>

        <TouchableOpacity style={styles.headerBtn} onPress={handleClear} disabled={isLoading}>
          <Ionicons name="refresh-outline" size={18} color="#E2E8F0" />
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
        {/* ── Messages Feed ── */}
        <FlatList
          ref={flatListRef}
          data={messages}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <MessageBubble
              item={item}
              onRetry={(q) => handleSend(q, true)}
              disabled={isLoading}
            />
          )}
          contentContainerStyle={styles.listContent}
          ListFooterComponent={isLoading ? <TypingIndicator /> : null}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        />

        {/* ── Role-Specific Quick Prompts ── */}
        <View style={styles.chipsWrap}>
          <FlatList
            horizontal
            data={quickActions}
            keyExtractor={(item) => item.id}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipsList}
            renderItem={({ item }) => (
              <Pressable
                style={({ pressed }) => [
                  styles.chip,
                  pressed && styles.chipPressed,
                  isLoading && { opacity: 0.55 },
                ]}
                onPress={() => handleSend(item.query)}
                disabled={isLoading}
              >
                <MaterialCommunityIcons name={item.icon as any} size={13} color="#059669" />
                <Text style={styles.chipText}>{item.label}</Text>
              </Pressable>
            )}
          />
        </View>

        {/* ── Input Bar ── */}
        <View style={styles.inputRow}>
          <View style={styles.inputWrap}>
            <TextInput
              style={styles.input}
              placeholder="Ask about Khata, holds, mandi rates, buyers…"
              placeholderTextColor="#94A3B8"
              value={inputText}
              onChangeText={setInputText}
              multiline
              maxLength={MAX_INPUT_LENGTH}
              editable={!isLoading}
            />
            {inputText.length > 750 && (
              <Text style={styles.charCount}>
                {inputText.length}/{MAX_INPUT_LENGTH}
              </Text>
            )}
          </View>

          <TouchableOpacity
            onPress={() => handleSend(inputText)}
            disabled={!canSend}
            activeOpacity={0.8}
            style={[styles.sendBtn, canSend ? styles.sendOn : styles.sendOff]}
          >
            <Ionicons name="send" size={16} color={canSend ? '#FFFFFF' : '#94A3B8'} />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0F172A' },
  flex: { flex: 1, backgroundColor: '#F3F5F8' },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 11,
    backgroundColor: '#0F172A',
    borderBottomWidth: 1,
    borderBottomColor: '#1E293B',
  },
  headerBtn: {
    width: 36,
    height: 36,
    borderRadius: 9,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerMid: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 8,
  },
  brainBadge: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: { fontSize: 15, fontWeight: '800', color: '#FFFFFF', letterSpacing: -0.2 },
  onlineRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 },
  onlineDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#10B981' },
  onlineText: { fontSize: 10, color: '#94A3B8', fontWeight: '700', letterSpacing: 0.4 },

  // Messages
  listContent: { paddingHorizontal: 14, paddingTop: 14, paddingBottom: 10 },
  msgRow: { flexDirection: 'row', marginBottom: 12, alignItems: 'flex-end' },
  aiRow: { justifyContent: 'flex-start' },
  userRow: { justifyContent: 'flex-end' },

  aiAvatar: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: '#0F172A',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 8,
    marginBottom: 2,
  },
  aiAvatarError: { backgroundColor: '#FEE2E2' },

  aiBubble: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderBottomLeftRadius: 4,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  errorBubble: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  userBubble: {
    backgroundColor: '#0F172A',
    borderRadius: 14,
    borderBottomRightRadius: 4,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },

  aiTime: { fontSize: 10, color: '#94A3B8', marginTop: 6, textAlign: 'right', fontWeight: '600' },
  userTime: {
    fontSize: 10,
    color: 'rgba(226,232,240,0.6)',
    marginTop: 6,
    textAlign: 'right',
    fontWeight: '600',
  },

  retryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    marginTop: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  retryPillText: { fontSize: 11, fontWeight: '800', color: '#B91C1C' },

  // Markdown
  mdHeading: { fontSize: 14, fontWeight: '800', marginTop: 2 },
  mdBase: { fontSize: 13.5, lineHeight: 20 },
  bulletRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 7 },
  bulletDot: { width: 5, height: 5, borderRadius: 3, marginTop: 8 },
  numPrefix: { fontSize: 13, fontWeight: '800', lineHeight: 20 },

  // Typing
  typingRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  typingBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderBottomLeftRadius: 4,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 9,
  },
  typingLabel: { fontSize: 12, color: '#64748B', fontWeight: '600' },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#059669' },

  // Quick Chips
  chipsWrap: {
    backgroundColor: '#F3F5F8',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  chipsList: { paddingHorizontal: 12, paddingBottom: 8, gap: 7 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  chipPressed: { backgroundColor: '#ECFDF5', borderColor: '#059669' },
  chipText: { fontSize: 12, color: '#0F172A', fontWeight: '700' },

  // Input Dock
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 12,
    paddingVertical: 9,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    gap: 8,
  },
  inputWrap: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 12,
    paddingVertical: Platform.OS === 'ios' ? 10 : 7,
  },
  input: {
    fontSize: 14,
    color: '#0F172A',
    maxHeight: 100,
    textAlignVertical: 'top',
    includeFontPadding: false,
  },
  charCount: { fontSize: 10, color: '#64748B', textAlign: 'right', marginTop: 3 },
  sendBtn: {
    width: 42,
    height: 42,
    borderRadius: 11,
    justifyContent: 'center',
    alignItems: 'center',
  },
  sendOn: { backgroundColor: '#059669' },
  sendOff: { backgroundColor: '#E2E8F0' },
});