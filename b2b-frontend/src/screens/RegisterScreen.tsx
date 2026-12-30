import React, { useState, useContext, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Image,
  StatusBar,
  TextInputProps,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { AuthContext } from '../context/AuthContext';

type TextInputRef = React.ComponentRef<typeof TextInput>;

// Update this path if your screens folder is at a different depth
const BRAND_LOGO = require('../../assets/dukaansetu-logo.png');

const BRAND_GREEN = '#165B33';
const TERRACOTTA = '#D85130';
const SLATE_DARK = '#0F172A';

type Role = 'RETAILER' | 'WHOLESALER' | 'FARMER';

const ROLES: { key: Role; label: string; icon: string; desc: string }[] = [
  {
    key: 'RETAILER',
    label: 'Retailer',
    icon: 'storefront-outline',
    desc: 'Source bulk stock locally',
  },
  {
    key: 'WHOLESALER',
    label: 'Wholesaler',
    icon: 'warehouse',
    desc: 'Arhatiya & bulk supply',
  },
  {
    key: 'FARMER',
    label: 'Farmer',
    icon: 'sprout-outline',
    desc: 'Sell harvest to mandis',
  },
];

// ─── Password Strength ────────────────────────────────────────────────────────
const getStrength = (pw: string): { level: number; label: string; color: string } => {
  if (!pw) return { level: 0, label: '', color: '#E2E8F0' };
  let score = 0;
  if (pw.length >= 8) score++;
  if (/[A-Z]/.test(pw)) score++;
  if (/[0-9]/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;

  const map = [
    { level: 0, label: '', color: '#E2E8F0' },
    { level: 1, label: 'Weak', color: '#DC2626' },
    { level: 2, label: 'Fair', color: '#D97706' },
    { level: 3, label: 'Good', color: '#0284C7' },
    { level: 4, label: 'Strong', color: '#16A34A' },
  ];
  return map[score] ?? map[0];
};

// ─── Labelled Input ───────────────────────────────────────────────────────────
interface LabelledInputProps extends TextInputProps {
  label: string;
  error?: string;
  prefix?: React.ReactNode;
  suffix?: React.ReactNode;
}

const LabelledInput = React.forwardRef<TextInputRef, LabelledInputProps>(
  ({ label, error, prefix, suffix, style, ...props }, ref) => (
    <View style={fieldStyles.wrapper}>
      <Text style={fieldStyles.label}>{label}</Text>
      <View style={[fieldStyles.row, error ? fieldStyles.rowError : null]}>
        {prefix}
        <TextInput
          ref={ref}
          style={[fieldStyles.input, style]}
          placeholderTextColor="#94A3B8"
          {...props}
        />
        {suffix}
      </View>
      {error ? <Text style={fieldStyles.error}>{error}</Text> : null}
    </View>
  )
);

LabelledInput.displayName = 'LabelledInput';

const fieldStyles = StyleSheet.create({
  wrapper: { marginBottom: 14 },
  label: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 6,
    letterSpacing: 0.2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 12,
    minHeight: 48,
  },
  rowError: { borderColor: '#DC2626', backgroundColor: '#FEF2F2' },
  input: {
    flex: 1,
    fontSize: 15,
    color: SLATE_DARK,
    paddingVertical: Platform.OS === 'ios' ? 12 : 9,
  },
  error: { fontSize: 11.5, color: '#DC2626', fontWeight: '600', marginTop: 4, marginLeft: 2 },
});

// ─── Main Screen ──────────────────────────────────────────────────────────────
export default function RegisterScreen({ navigation }: any) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [role, setRole] = useState<Role>('RETAILER');
  const [showPw, setShowPw] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const phoneRef = useRef<TextInputRef>(null);
  const cityRef = useRef<TextInputRef>(null);
  const pwRef = useRef<TextInputRef>(null);
  const confirmRef = useRef<TextInputRef>(null);

  // @ts-ignore
  const { registerUser } = useContext(AuthContext);

  const strength = getStrength(password);

  const clearError = (key: string) =>
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });

  // Supports typing 10 digits OR pasting +919810000001 / 919810000001 / 09810000001
  const handlePhoneChange = (text: string) => {
    let digits = text.replace(/\D/g, '');
    if (digits.length >= 12 && digits.startsWith('91')) {
      digits = digits.slice(2);
    } else if (digits.length === 11 && digits.startsWith('0')) {
      digits = digits.slice(1);
    }
    setPhone(digits.slice(0, 10));
    clearError('phone');
  };

  const validate = (): boolean => {
    const e: Record<string, string> = {};

    if (!name.trim()) e.name = 'Full name or firm name is required';
    else if (name.trim().length < 2) e.name = 'Name must be at least 2 characters';

    const digits = phone.replace(/\D/g, '');
    if (!digits) e.phone = 'Mobile number is required';
    else if (digits.length !== 10) e.phone = 'Enter a valid 10-digit number';

    if (!city.trim()) e.city = 'City or district is required';
    else if (city.trim().length < 2) e.city = 'Enter a valid city or district name';

    if (!password) e.password = 'Password is required';
    else if (password.length < 8) e.password = 'Password must be at least 8 characters';

    if (!confirmPw) e.confirmPw = 'Please confirm your password';
    else if (confirmPw !== password) e.confirmPw = 'Passwords do not match';

    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleRegister = async () => {
    if (loading || !validate()) return;

    setLoading(true);
    try {
      const formattedPhone = `+91${phone.replace(/\D/g, '')}`;
      const response = await registerUser(
        name.trim(),
        formattedPhone,
        password,
        role,
        city.trim()
      );
      if (!response?.success) {
        Alert.alert('Registration Failed', response?.message ?? 'Please check your details and try again.');
      }
    } catch {
      Alert.alert('Connection Error', 'Unable to connect. Check your internet connection.');
    } finally {
      setLoading(false);
    }
  };

  const showPolicyInfo = () => {
    Alert.alert(
      'DukaanSetu Trade Terms',
      'Trade records, Khata ledgers, and verified delivery ratings are maintained per registered business account.'
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <StatusBar barStyle="dark-content" />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* ── Top Bar + Compact Logo Banner ──────────────────────────────── */}
          <View style={styles.brandBanner}>
            <View style={styles.topNavRow}>
              <TouchableOpacity
                style={styles.backBtn}
                onPress={() => navigation.goBack()}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="arrow-back" size={20} color={SLATE_DARK} />
                <Text style={styles.backText}>Back</Text>
              </TouchableOpacity>
              <Text style={styles.topNavTitle}>New Trade Account</Text>
              <View style={{ width: 64 }} />
            </View>

            <View style={styles.logoFrame}>
              <Image source={BRAND_LOGO} style={styles.logoImage} resizeMode="contain" />
            </View>
          </View>

          <View style={styles.bodyWrap}>
            {/* ── Role Selector Card ───────────────────────────────────────── */}
            <View style={styles.card}>
              <Text style={styles.sectionLabel}>1. SELECT YOUR TRADE ROLE</Text>
              <View style={styles.roleRow}>
                {ROLES.map((r) => {
                  const active = role === r.key;
                  return (
                    <TouchableOpacity
                      key={r.key}
                      style={[styles.roleCard, active && styles.roleCardActive]}
                      onPress={() => setRole(r.key)}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.roleIconWrap, active && styles.roleIconWrapActive]}>
                        <MaterialCommunityIcons
                          name={r.icon as any}
                          size={22}
                          color={active ? '#FFFFFF' : '#475569'}
                        />
                      </View>
                      <Text style={[styles.roleLabel, active && styles.roleLabelActive]}>
                        {r.label}
                      </Text>
                      <Text style={[styles.roleDesc, active && styles.roleDescActive]}>
                        {r.desc}
                      </Text>
                      {active && (
                        <View style={styles.roleCheck}>
                          <Ionicons name="checkmark" size={11} color="#FFFFFF" />
                        </View>
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* ── Account Details Card ─────────────────────────────────────── */}
            <View style={styles.card}>
              <Text style={styles.sectionLabel}>2. ACCOUNT &amp; DISTRICT DETAILS</Text>

              <LabelledInput
                label="Full Name / Shop or Firm Name"
                placeholder="e.g. Aggarwal Traders"
                value={name}
                onChangeText={(t) => {
                  setName(t);
                  clearError('name');
                }}
                returnKeyType="next"
                onSubmitEditing={() => phoneRef.current?.focus()}
                autoCapitalize="words"
                autoComplete="name"
                textContentType="name"
                error={errors.name}
                prefix={
                  <Ionicons
                    name="person-outline"
                    size={17}
                    color="#64748B"
                    style={styles.inputIcon}
                  />
                }
              />

              <LabelledInput
                ref={phoneRef}
                label="Mobile Number"
                placeholder="10-digit mobile number"
                keyboardType="phone-pad"
                value={phone}
                onChangeText={handlePhoneChange}
                returnKeyType="next"
                onSubmitEditing={() => cityRef.current?.focus()}
                autoComplete="tel"
                textContentType="telephoneNumber"
                error={errors.phone}
                prefix={
                  <View style={styles.phonePrefix}>
                    <Text style={styles.phonePrefixText}>+91</Text>
                  </View>
                }
              />

              <LabelledInput
                ref={cityRef}
                label="City / District Mandi"
                placeholder="e.g. Ferozepur, Ludhiana, Delhi"
                value={city}
                onChangeText={(t) => {
                  setCity(t);
                  clearError('city');
                }}
                returnKeyType="next"
                onSubmitEditing={() => pwRef.current?.focus()}
                autoCapitalize="words"
                error={errors.city}
                prefix={
                  <Ionicons
                    name="location-outline"
                    size={17}
                    color="#64748B"
                    style={styles.inputIcon}
                  />
                }
              />

              <LabelledInput
                ref={pwRef}
                label="Password"
                placeholder="Minimum 8 characters"
                secureTextEntry={!showPw}
                autoCapitalize="none"
                autoCorrect={false}
                value={password}
                onChangeText={(t) => {
                  setPassword(t);
                  clearError('password');
                }}
                returnKeyType="next"
                onSubmitEditing={() => confirmRef.current?.focus()}
                autoComplete="new-password"
                textContentType="newPassword"
                error={errors.password}
                prefix={
                  <Ionicons
                    name="lock-closed-outline"
                    size={17}
                    color="#64748B"
                    style={styles.inputIcon}
                  />
                }
                suffix={
                  <TouchableOpacity
                    onPress={() => setShowPw((v) => !v)}
                    style={styles.eyeBtn}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons
                      name={showPw ? 'eye-off-outline' : 'eye-outline'}
                      size={20}
                      color="#64748B"
                    />
                  </TouchableOpacity>
                }
              />

              {password.length > 0 && (
                <View style={styles.strengthWrapper}>
                  <View style={styles.strengthBars}>
                    {[1, 2, 3, 4].map((i) => (
                      <View
                        key={i}
                        style={[
                          styles.strengthSegment,
                          { backgroundColor: i <= strength.level ? strength.color : '#E2E8F0' },
                        ]}
                      />
                    ))}
                  </View>
                  {strength.label ? (
                    <Text style={[styles.strengthLabel, { color: strength.color }]}>
                      {strength.label}
                    </Text>
                  ) : null}
                </View>
              )}

              <LabelledInput
                ref={confirmRef}
                label="Confirm Password"
                placeholder="Re-enter your password"
                secureTextEntry={!showConfirm}
                autoCapitalize="none"
                autoCorrect={false}
                value={confirmPw}
                onChangeText={(t) => {
                  setConfirmPw(t);
                  clearError('confirmPw');
                }}
                returnKeyType="done"
                onSubmitEditing={handleRegister}
                autoComplete="new-password"
                textContentType="newPassword"
                error={errors.confirmPw}
                prefix={
                  <Ionicons
                    name="shield-checkmark-outline"
                    size={17}
                    color="#64748B"
                    style={styles.inputIcon}
                  />
                }
                suffix={
                  <TouchableOpacity
                    onPress={() => setShowConfirm((v) => !v)}
                    style={styles.eyeBtn}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons
                      name={showConfirm ? 'eye-off-outline' : 'eye-outline'}
                      size={20}
                      color="#64748B"
                    />
                  </TouchableOpacity>
                }
              />

              <TouchableOpacity
                style={[styles.registerBtn, loading && styles.registerBtnDisabled]}
                onPress={handleRegister}
                disabled={loading}
                activeOpacity={0.85}
              >
                {loading ? (
                  <View style={styles.loadingRow}>
                    <ActivityIndicator color="#FFFFFF" size="small" />
                    <Text style={styles.registerBtnText}> Creating account…</Text>
                  </View>
                ) : (
                  <View style={styles.loadingRow}>
                    <Text style={styles.registerBtnText}>Create Trade Account</Text>
                    <Ionicons name="arrow-forward" size={17} color="#FFFFFF" style={{ marginLeft: 6 }} />
                  </View>
                )}
              </TouchableOpacity>

              <TouchableOpacity onPress={showPolicyInfo} activeOpacity={0.7}>
                <Text style={styles.termsNote}>
                  By registering, you agree to DukaanSetu’s{' '}
                  <Text style={styles.termsLink}>Terms of Service</Text> &amp;{' '}
                  <Text style={styles.termsLink}>Privacy Policy</Text>
                </Text>
              </TouchableOpacity>
            </View>

            {/* ── Login Link ───────────────────────────────────────────────── */}
            <View style={styles.loginRow}>
              <Text style={styles.loginPrompt}>Already registered? </Text>
              <TouchableOpacity onPress={() => navigation.goBack()}>
                <Text style={styles.loginLink}>Sign In</Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FFFFFF' },
  flex: { flex: 1, backgroundColor: '#F3F5F8' },
  scroll: { flexGrow: 1, paddingBottom: 34 },

  // White Header + Logo
  brandBanner: {
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    paddingTop: 8,
    paddingBottom: 12,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  topNavRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    width: 64,
    paddingVertical: 4,
  },
  backText: { fontSize: 13, fontWeight: '700', color: SLATE_DARK },
  topNavTitle: { fontSize: 14, fontWeight: '800', color: SLATE_DARK },
  logoFrame: {
    width: 176,
    height: 112,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  logoImage: {
    width: 176,
    height: 176,
  },

  bodyWrap: { paddingHorizontal: 16, paddingTop: 16 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
  },
  sectionLabel: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.9,
    marginBottom: 12,
  },

  // Role Selector
  roleRow: { flexDirection: 'row', gap: 8 },
  roleCard: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 6,
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    position: 'relative',
  },
  roleCardActive: {
    borderColor: BRAND_GREEN,
    backgroundColor: '#F0FDF4',
  },
  roleIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#E2E8F0',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 7,
  },
  roleIconWrapActive: { backgroundColor: BRAND_GREEN },
  roleLabel: { fontSize: 12.5, fontWeight: '800', color: '#334155', marginBottom: 3 },
  roleLabelActive: { color: BRAND_GREEN },
  roleDesc: { fontSize: 10, color: '#64748B', textAlign: 'center', lineHeight: 13 },
  roleDescActive: { color: '#14532D' },
  roleCheck: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 17,
    height: 17,
    borderRadius: 9,
    backgroundColor: TERRACOTTA,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Input Helpers
  inputIcon: { marginRight: 8 },
  phonePrefix: {
    paddingRight: 10,
    borderRightWidth: 1,
    borderRightColor: '#CBD5E1',
    marginRight: 10,
  },
  phonePrefixText: { fontSize: 14, fontWeight: '800', color: SLATE_DARK },
  eyeBtn: { paddingLeft: 8 },

  // Strength Bar
  strengthWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: -6,
    marginBottom: 14,
  },
  strengthBars: { flexDirection: 'row', gap: 4, flex: 1 },
  strengthSegment: { flex: 1, height: 4, borderRadius: 3 },
  strengthLabel: { fontSize: 11.5, fontWeight: '700', minWidth: 42, textAlign: 'right' },

  // Submit Button
  registerBtn: {
    backgroundColor: BRAND_GREEN,
    borderRadius: 11,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  registerBtnDisabled: { backgroundColor: '#649B7A' },
  registerBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800', letterSpacing: 0.2 },
  loadingRow: { flexDirection: 'row', alignItems: 'center' },

  termsNote: {
    fontSize: 11,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 12,
    lineHeight: 16,
  },
  termsLink: { color: TERRACOTTA, fontWeight: '700' },

  loginRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: 4 },
  loginPrompt: { fontSize: 14, color: '#475569' },
  loginLink: { fontSize: 14, fontWeight: '800', color: TERRACOTTA },
});