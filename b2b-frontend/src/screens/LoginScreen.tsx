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

// ─── Capability Pill ──────────────────────────────────────────────────────────
const CapabilityPill = ({ icon, label }: { icon: string; label: string }) => (
  <View style={styles.pill}>
    <MaterialCommunityIcons name={icon as any} size={13} color={BRAND_GREEN} />
    <Text style={styles.pillText}>{label}</Text>
  </View>
);

// ─── Labelled Input ───────────────────────────────────────────────────────────
interface LabelledInputProps extends TextInputProps {
  label: string;
  error?: string;
  prefix?: React.ReactNode;
  suffix?: React.ReactNode;
}

const LabelledInput = React.forwardRef<TextInputRef, LabelledInputProps>(
  ({ label, error, prefix, suffix, style, ...props }, ref) => (
    <View style={styles.fieldWrapper}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={[styles.inputRow, error ? styles.inputRowError : null]}>
        {prefix}
        <TextInput
          ref={ref}
          style={[styles.input, style]}
          placeholderTextColor="#94A3B8"
          {...props}
        />
        {suffix}
      </View>
      {error ? <Text style={styles.fieldError}>{error}</Text> : null}
    </View>
  )
);

LabelledInput.displayName = 'LabelledInput';

// ─── Main Screen ──────────────────────────────────────────────────────────────
export default function LoginScreen({ navigation }: any) {
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<{ phone?: string; password?: string }>({});

  const passwordRef = useRef<TextInputRef>(null);

  // @ts-ignore
  const { login } = useContext(AuthContext);

  // Supports typing 10 digits OR pasting +919810000001 / 919810000001 / 09810000001
  const handlePhoneChange = (text: string) => {
    let digits = text.replace(/\D/g, '');
    if (digits.length >= 12 && digits.startsWith('91')) {
      digits = digits.slice(2);
    } else if (digits.length === 11 && digits.startsWith('0')) {
      digits = digits.slice(1);
    }
    setPhone(digits.slice(0, 10));
    if (errors.phone) setErrors((e) => ({ ...e, phone: undefined }));
  };

  const validate = (): boolean => {
    const newErrors: typeof errors = {};
    const digits = phone.replace(/\D/g, '');

    if (!digits) {
      newErrors.phone = 'Mobile number is required';
    } else if (digits.length !== 10) {
      newErrors.phone = 'Enter a valid 10-digit mobile number';
    }

    if (!password) {
      newErrors.password = 'Password is required';
    } else if (password.length < 4) {
      newErrors.password = 'Password is too short';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleLogin = async () => {
    if (loading || !validate()) return;

    setLoading(true);
    try {
      const formattedPhone = `+91${phone.replace(/\D/g, '')}`;
      const response = await login(formattedPhone, password);
      if (!response?.success) {
        Alert.alert(
          'Sign In Failed',
          response?.message ?? 'Invalid mobile number or password. Please try again.'
        );
      }
    } catch {
      Alert.alert('Connection Error', 'Unable to reach DukaanSetu servers. Check your network.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <StatusBar barStyle="dark-content"  />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* ── Seamless White Brand Masthead ──────────────────────────────── */}
          <View style={styles.brandBanner}>
            <View style={styles.logoFrame}>
              <Image source={BRAND_LOGO} style={styles.logoImage} resizeMode="contain" />
            </View>

            <Text style={styles.networkTag}>B2B AGRI-TRADE &amp; DIGITAL KHATA NETWORK</Text>

            <View style={styles.pillRow}>
              <CapabilityPill icon="store-check-outline" label="Verified Mandi" />
              <CapabilityPill icon="book-open-page-variant-outline" label="Digital Khata" />
              <CapabilityPill icon="truck-delivery-outline" label="Live Dispatch" />
            </View>
          </View>

          {/* ── Sign In Card ───────────────────────────────────────────────── */}
          <View style={styles.bodyWrap}>
            <View style={styles.card}>
              <Text style={styles.cardKicker}>TRADER ACCESS</Text>
              <Text style={styles.cardTitle}>Sign in to your account</Text>
              <Text style={styles.cardSubtitle}>
                Access live mandi lots, dispatches, and Khata settlements
              </Text>

              {/* Phone Input */}
              <LabelledInput
                label="Mobile Number"
                placeholder="10-digit registered number"
                keyboardType="phone-pad"
                value={phone}
                onChangeText={handlePhoneChange}
                returnKeyType="next"
                onSubmitEditing={() => passwordRef.current?.focus()}
                autoComplete="tel"
                textContentType="telephoneNumber"
                error={errors.phone}
                prefix={
                  <View style={styles.phonePrefix}>
                    <Text style={styles.phonePrefixText}>+91</Text>
                  </View>
                }
              />

              {/* Password Input */}
              <LabelledInput
                ref={passwordRef}
                label="Password"
                placeholder="Enter your password"
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                value={password}
                onChangeText={(t) => {
                  setPassword(t);
                  if (errors.password) setErrors((e) => ({ ...e, password: undefined }));
                }}
                returnKeyType="done"
                onSubmitEditing={handleLogin}
                autoComplete="password"
                textContentType="password"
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
                    onPress={() => setShowPassword((v) => !v)}
                    style={styles.eyeButton}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons
                      name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                      size={20}
                      color="#64748B"
                    />
                  </TouchableOpacity>
                }
              />

              {/* Forgot Password */}
              <TouchableOpacity
                onPress={() => navigation.navigate('ForgotPassword')}
                style={styles.forgotWrapper}
              >
                <Text style={styles.forgotText}>Forgot password?</Text>
              </TouchableOpacity>

              {/* Login Button */}
              <TouchableOpacity
                style={[styles.loginButton, loading && styles.loginButtonDisabled]}
                onPress={handleLogin}
                disabled={loading}
                activeOpacity={0.85}
              >
                {loading ? (
                  <View style={styles.loadingRow}>
                    <ActivityIndicator color="#FFFFFF" size="small" />
                    <Text style={styles.loginButtonText}> Signing in…</Text>
                  </View>
                ) : (
                  <View style={styles.loadingRow}>
                    <Text style={styles.loginButtonText}>Sign In</Text>
                    <Ionicons name="arrow-forward" size={17} color="#FFFFFF" style={{ marginLeft: 6 }} />
                  </View>
                )}
              </TouchableOpacity>
            </View>

            {/* ── Register CTA ─────────────────────────────────────────────── */}
            <View style={styles.registerRow}>
              <Text style={styles.registerPrompt}>New to DukaanSetu? </Text>
              <TouchableOpacity onPress={() => navigation.navigate('Register')}>
                <Text style={styles.registerLink}>Register Business</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.footerNote}>
              Built for Farmers, Arhatiyas, Wholesalers &amp; Retailers
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FFFFFF' },
  flex: { flex: 1, backgroundColor: '#F3F5F8' },
  scroll: { flexGrow: 1, paddingBottom: 28 },

  // Brand Masthead (white surface blends cleanly with white-background logo PNG)
  brandBanner: {
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    paddingTop: 14,
    paddingBottom: 18,
    paddingHorizontal: 20,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  logoFrame: {
    width: 220,
    height: 148,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  logoImage: {
    width: 220,
    height: 220,
  },
  networkTag: {
    fontSize: 10,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 1,
    marginTop: 2,
    marginBottom: 12,
    textAlign: 'center',
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  pillText: { fontSize: 11, fontWeight: '700', color: '#334155' },

  // Body & Form Card
  bodyWrap: { paddingHorizontal: 16, paddingTop: 18 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 18,
  },
  cardKicker: {
    fontSize: 10,
    fontWeight: '800',
    color: BRAND_GREEN,
    letterSpacing: 1,
    marginBottom: 4,
  },
  cardTitle: { fontSize: 21, fontWeight: '800', color: SLATE_DARK, letterSpacing: -0.3 },
  cardSubtitle: { fontSize: 13, color: '#64748B', marginTop: 3, marginBottom: 20 },

  // Input Fields
  fieldWrapper: { marginBottom: 15 },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 6,
    letterSpacing: 0.2,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 12,
    minHeight: 48,
  },
  inputRowError: { borderColor: '#DC2626', backgroundColor: '#FEF2F2' },
  input: {
    flex: 1,
    fontSize: 15,
    color: SLATE_DARK,
    paddingVertical: Platform.OS === 'ios' ? 12 : 9,
  },
  inputIcon: { marginRight: 8 },
  fieldError: { fontSize: 11.5, color: '#DC2626', fontWeight: '600', marginTop: 4, marginLeft: 2 },

  phonePrefix: {
    paddingRight: 10,
    borderRightWidth: 1,
    borderRightColor: '#CBD5E1',
    marginRight: 10,
  },
  phonePrefixText: { fontSize: 14, fontWeight: '800', color: SLATE_DARK },
  eyeButton: { paddingLeft: 8 },

  // Forgot
  forgotWrapper: { alignItems: 'flex-end', marginTop: -6, marginBottom: 18 },
  forgotText: { fontSize: 12.5, fontWeight: '700', color: TERRACOTTA },

  // Primary CTA
  loginButton: {
    backgroundColor: BRAND_GREEN,
    borderRadius: 11,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loginButtonDisabled: { backgroundColor: '#649B7A' },
  loginButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800', letterSpacing: 0.2 },
  loadingRow: { flexDirection: 'row', alignItems: 'center' },

  // Footer
  registerRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center' },
  registerPrompt: { fontSize: 14, color: '#475569' },
  registerLink: { fontSize: 14, fontWeight: '800', color: TERRACOTTA },
  footerNote: {
    textAlign: 'center',
    fontSize: 11,
    color: '#94A3B8',
    fontWeight: '600',
    marginTop: 14,
  },
});